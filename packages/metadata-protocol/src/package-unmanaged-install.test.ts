// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0131 D6] The `unmanaged` install mode's copy-once import — the plan
 * (`package-unmanaged-install.ts`) and the verb
 * (`ObjectStackProtocolImplementation.importUnmanagedPackage`).
 *
 * The pins are the stage-0 plan's acceptance for this stage, each built here:
 *
 *  - every item is copied with `package_id` = the new base and
 *    `organization_id` NULL, and nothing lands under the source id;
 *  - a walled REQUESTED posture is refused with code + status and ZERO writes
 *    (no base record, no row) — with a lit control on `single`;
 *  - a collision is refused before the base is created;
 *  - a mid-copy failure leaves no base and no row;
 *  - a follow-up save on a copied item succeeds: editability shown by a
 *    write, not by a flag;
 *  - a runtime-uncreatable type or code is refused before any write, and the
 *    `OS_METADATA_WRITABLE` hatch does not open it;
 *  - the package's protection lock is not copied (ADR-0010 §3.3; the ruling on
 *    the D6 lock fork, record 6119681934): a locked item's copy carries no
 *    `_lock` / `_lockReason` / `_lockSource`, the next save edits it, and the
 *    answer's `strippedLocks` names each lock dropped with its reason.
 *
 * Refusals are asserted as the envelope an HTTP boundary answers with
 * (`resolveThrownHttpError`), never as a bare throw.
 *
 * The engine below is a stub: this package cannot import `@objectstack/objectql`
 * (that package depends on this one). It keeps real rows, so the REAL save
 * door, the REAL install primitive and the REAL uninstall run against it; its
 * write verbs route through the producer's own dispatch predicates.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { ImportUnmanagedPackageResponseSchema } from '@objectstack/spec/api';
import { DEFAULT_METADATA_TYPE_REGISTRY, getMetadataTypeSchema, listMetadataTypeSchemaTypes } from '@objectstack/spec/kernel';
import { applyProtection } from '@objectstack/spec/shared';
import { resolveThrownHttpError } from '@objectstack/types';
import {
    UNMANAGED_IMPORT_COLLECTIONS,
    packageTranslationItems,
    planUnmanagedImport,
    stripUnmanagedImportLock,
    unmanagedTranslationItemName,
} from './package-unmanaged-install.js';
import { ObjectStackProtocolImplementation, overlaySchemaDeclaredKey } from './protocol.js';
import { resetEnvWritableMetadataTypes } from './sys-metadata-repository.js';

type Row = Record<string, any>;

/** Equality, `null` and `$in`; any other operator is refused, so a matcher that ignored one cannot prove anything. */
function matches(row: Row, where: Record<string, unknown> = {}): boolean {
    for (const [key, want] of Object.entries(where)) {
        if (want === undefined) continue;
        if (key.startsWith('$')) throw new Error(`stub engine: unsupported operator ${key}`);
        const have = row[key] ?? null;
        if (want !== null && typeof want === 'object' && !Array.isArray(want)) {
            const ops = Object.keys(want);
            if (ops.length !== 1 || ops[0] !== '$in') throw new Error(`stub engine: unsupported operator ${ops.join(',')}`);
            if (!(want as { $in: unknown[] }).$in.includes(have)) return false;
            continue;
        }
        if (have !== want) return false;
    }
    return true;
}

/** A stub engine that keeps rows, and a registry that keeps packages and namespaces. */
function makeEngine(opts: { artifacts?: Array<{ type: string; name: string; packageId: string }>; owners?: Record<string, string[]> } = {}) {
    const tables = new Map<string, Row[]>();
    const table = (name: string) => {
        if (!tables.has(name)) tables.set(name, []);
        return tables.get(name)!;
    };
    let nextId = 0;
    const writes: Array<{ op: string; table: string }> = [];
    const packages = new Map<string, any>();
    const namespaces = new Map<string, Set<string>>(
        Object.entries(opts.owners ?? {}).map(([ns, ids]) => [ns, new Set(ids)]),
    );
    const artifacts = opts.artifacts ?? [];
    // What the registry was handed — the body every read then serves.
    const registered: Array<{ type: string; item: any }> = [];
    const objects: Array<{ item: any; packageId: string }> = [];
    const ddl: string[] = [];
    const engine: any = {
        async syncObjectSchema(name: any) { ddl.push(`sync ${typeof name === 'string' ? name : name?.name}`); },
        async dropObjectSchema(name: any) { ddl.push(`drop ${typeof name === 'string' ? name : name?.name}`); },
        async find(t: string, q?: { where?: Record<string, unknown>; limit?: number }) {
            const rows = table(t).filter((r) => matches(r, q?.where));
            // The caller's bound, after the filter, by presence — as the engine applies it.
            return typeof q?.limit === 'number' ? rows.slice(0, q.limit) : rows;
        },
        async findOne(t: string, q: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(t, q);
            return table(t).find((r) => matches(r, q.where)) ?? null;
        },
        // One record, or the batch the seed loader inserts a dataset in.
        async insert(t: string, data: Row | Row[]): Promise<Row | Row[]> {
            const one = (record: Row) => {
                writes.push({ op: 'insert', table: t });
                nextId += 1;
                const row = { id: `r_${nextId}`, ...record };
                table(t).push(row);
                return { ...row };
            };
            return Array.isArray(data) ? data.map(one) : one(data);
        },
        async update(t: string, data: Row, q?: Record<string, unknown>) {
            assertEngineUpdateDispatch(data, q);
            writes.push({ op: 'update', table: t });
            const where = (q as { where?: Record<string, unknown> } | undefined)?.where;
            const hit = table(t).filter((r) => matches(r, where));
            for (const r of hit) Object.assign(r, data);
            return { id: hit[0]?.id ?? null };
        },
        async delete(t: string, q?: Record<string, unknown>) {
            assertEngineDeleteDispatch(q);
            writes.push({ op: 'delete', table: t });
            const where = (q as { where?: Record<string, unknown> } | undefined)?.where;
            const keep = table(t).filter((r) => !matches(r, where));
            const deleted = table(t).length - keep.length;
            tables.set(t, keep);
            return { deleted };
        },
        registry: {
            registerItem: (type: string, item: any) => { registered.push({ type, item }); },
            // The OBJECT schema every data and metadata read serves, and the
            // package it is registered under.
            registerObject: (item: any, packageId: string) => { objects.push({ item, packageId }); },
            unregisterItem: () => {},
            listItems: () => [],
            getItem: () => undefined,
            getObject: () => undefined,
            getArtifactItem: (type: string, name: string) => {
                const hit = artifacts.find((a) => a.type === type && a.name === name);
                return hit ? { name, _packageId: hit.packageId } : undefined;
            },
            getPackage: (id: string) => packages.get(id),
            installPackage: (manifest: any) => {
                const pkg = { manifest, status: 'installed', enabled: true };
                packages.set(manifest.id, pkg);
                if (manifest.namespace) {
                    if (!namespaces.has(manifest.namespace)) namespaces.set(manifest.namespace, new Set());
                    namespaces.get(manifest.namespace)!.add(manifest.id);
                }
                return pkg;
            },
            uninstallPackage: (id: string) => {
                const pkg = packages.get(id);
                packages.delete(id);
                if (pkg?.manifest?.namespace) namespaces.get(pkg.manifest.namespace)?.delete(id);
            },
            getNamespaceOwners: (ns: string) => [...(namespaces.get(ns) ?? [])],
        },
    };
    return { engine, table, writes, packages, registered, objects, ddl };
}

function makeProtocol(opts: Parameters<typeof makeEngine>[0] = {}) {
    const harness = makeEngine(opts);
    const protocol = new ObjectStackProtocolImplementation(harness.engine, () => new Map()) as any;
    return { ...harness, protocol };
}

/** A small, schema-valid package body — an object, a view of it, and an app. */
function crmBody(extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id: 'com.example.crm',
        namespace: 'crm',
        version: '4.0.0',
        type: 'app',
        name: 'CRM',
        scope: 'cloud',
        objects: [{
            name: 'crm_lead',
            label: 'Lead',
            sharingModel: 'private',
            fields: { title: { type: 'text', label: 'Title' } },
        }],
        views: [{
            name: 'crm_lead_open',
            label: 'Open leads',
            object: 'crm_lead',
            viewKind: 'list',
            columns: [{ field: 'title', label: 'Title' }],
        }],
        // Not this verb's: seeds are data, and the door states what it did with them.
        data: [{ object: 'crm_lead', records: [{ title: 'First' }] }],
        // An empty bundle list converts into no `translation` item.
        translations: [],
        i18n: { defaultLocale: 'en' },
        ...extra,
    };
}

async function refusalOf(run: () => Promise<unknown>): Promise<any> {
    try {
        await run();
    } catch (e) {
        return e;
    }
    throw new Error('expected the call to be refused, but it resolved');
}

const registryCreatable = (type: string) =>
    DEFAULT_METADATA_TYPE_REGISTRY.find((e) => e.type === type)?.allowRuntimeCreate ?? true;
const registryLoadOrder = (type: string) =>
    DEFAULT_METADATA_TYPE_REGISTRY.find((e) => e.type === type)?.loadOrder ?? Number.MAX_SAFE_INTEGER;
/** The save door's own answer to "does this type declare `protection`", as the verb asks it. */
const protectionDeclarationOf = (type: string) => overlaySchemaDeclaredKey(type, 'protection');
const plan = (body: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    planUnmanagedImport(body, {
        isRuntimeCreatable: registryCreatable, loadOrderOf: registryLoadOrder, protectionDeclarationOf, ...extra,
    });

const ENV_KEYS = ['OS_TENANCY_POSTURE', 'OS_MULTI_ORG_ENABLED', 'OS_METADATA_WRITABLE'] as const;
const saved: Record<string, string | undefined> = {};
beforeEach(() => {
    for (const k of ENV_KEYS) saved[k] = process.env[k];
    for (const k of ENV_KEYS) delete process.env[k];
    resetEnvWritableMetadataTypes();
});
afterEach(() => {
    for (const k of ENV_KEYS) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
    }
    resetEnvWritableMetadataTypes();
});

// The key classification's totality against `ManifestSchema` and the stack
// definition is held in spec, beside both schemas and the table itself
// (`packages/spec/src/kernel/unmanaged-install.test.ts`), so the PR that adds a
// key to either schema is the one that reddens.

describe('planUnmanagedImport — what the body alone answers', () => {
    it('plans a NEW base: `<id>-copy`, the SOURCE namespace kept, no scope, the identity carried', () => {
        const p = plan(crmBody());
        expect(p.sourcePackageId).toBe('com.example.crm');
        expect(p.sourceVersion).toBe('4.0.0');
        expect(p.targetPackageId).toBe('com.example.crm-copy');
        expect(p.namespace).toBe('crm');
        expect(p.baseManifest).toEqual({
            id: 'com.example.crm-copy',
            name: 'CRM',
            namespace: 'crm',
            version: '4.0.0',
            type: 'app',
        });
    });

    it('derives the namespace from the source id when the body declares none', () => {
        const { namespace: _ns, ...body } = crmBody();
        expect(plan(body).namespace).toBe('crm');
    });

    it('writes in registry loadOrder: the object before the view, the view before the app', () => {
        const p = plan(crmBody({ apps: [{ name: 'crm', label: 'CRM' }] }));
        expect(p.items.map((i) => `${i.type}/${i.name}`)).toEqual(['object/crm_lead', 'view/crm_lead_open', 'app/crm']);
    });

    it('names a view container by the object it binds, and lists the names it expands into', () => {
        const p = plan(crmBody({
            views: [{ object: 'crm_lead', list: { label: 'All', columns: [{ field: 'title' }] } }],
        }));
        const container = p.items.find((i) => i.type === 'view')!;
        expect(container.name).toBe('crm_lead');
        expect(container.expands.length).toBeGreaterThan(0);
    });

    it('leaves the door\'s keys and deployment configuration alone — neither copied nor refused', () => {
        const p = plan(crmBody({ requires: ['ui'], datasourceMapping: [] }));
        expect(p.items.map((i) => i.key)).not.toContain('data');
        expect(p.baseManifest).not.toHaveProperty('data');
        expect(p.baseManifest).not.toHaveProperty('i18n');
    });

    const uncreatable = UNMANAGED_IMPORT_COLLECTIONS.filter(([, type]) => !registryCreatable(type));
    it('has runtime-uncreatable collections to refuse — the premise, read off the registry', () => {
        expect(uncreatable.map(([key]) => key)).toEqual(expect.arrayContaining(['queues']));
        // [ADR-0153 D11] `jobs` left it too, for the `pull` run form alone; the
        // plan refuses the rest by item, below.
        expect(uncreatable.map(([key]) => key)).not.toContain('jobs');
        // [ADR-0164 D1] `agents` left the set: an agent is copied like any
        // runtime-creatable item, through the save door that judges its bounds.
        expect(uncreatable.map(([key]) => key)).not.toContain('agents');
    });

    for (const [key, type] of uncreatable) {
        it(`refuses \`${key}\` — '${type}' is runtime-uncreatable — with UNMANAGED_INSTALL_UNCOPYABLE / 422`, () => {
            let err: any;
            try { plan(crmBody({ [key]: [{ name: 'crm_probe' }] })); } catch (e) { err = e; }
            const envelope = resolveThrownHttpError(err);
            expect(envelope.status).toBe(422);
            expect(envelope.code).toBe('UNMANAGED_INSTALL_UNCOPYABLE');
            expect(err.details.findings.map((f: any) => f.key)).toEqual([key]);
        });
    }

    describe('[ADR-0153 D11] a job: the `pull` run form is copied, code is refused', () => {
        const schedule = { type: 'interval', intervalMs: 60_000 };
        const pull = { name: 'crm_pull', schedule, pull: { mapping: 'crm_customers' } };

        it('a job whose only run form is `pull` is planned like any other item', () => {
            const p = plan(crmBody({ jobs: [pull] }));
            expect(p.items.filter((i) => i.type === 'job').map((i) => i.name)).toEqual(['crm_pull']);
        });

        it.each([
            ['a `handler`', { name: 'crm_code', schedule, handler: 'sweep' }],
            ['a `body`', { name: 'crm_code', schedule, body: { language: 'js', source: 'return;' } }],
        ])('%s is refused, naming the job and not the pull job beside it', (_form, code) => {
            let err: any;
            try { plan(crmBody({ jobs: [pull, code] })); } catch (e) { err = e; }
            const envelope = resolveThrownHttpError(err);
            expect([envelope.status, envelope.code]).toEqual([422, 'UNMANAGED_INSTALL_UNCOPYABLE']);
            expect(err.details.findings).toHaveLength(1);
            expect(err.details.findings[0].key).toBe('jobs');
            expect(err.details.findings[0].reason).toContain("'crm_code'");
            expect(err.details.findings[0].reason).not.toContain('crm_pull');
        });
    });

    for (const key of ['functions', 'onEnable', 'plugins', 'main', 'objectExtensions', 'navigationContributions', 'settings', 'packages', 'not_a_package_key']) {
        it(`refuses a body carrying \`${key}\` with UNMANAGED_INSTALL_UNCOPYABLE / 422, naming the key`, () => {
            let err: any;
            try { plan(crmBody({ [key]: key === 'onEnable' ? 'hook' : [{}] })); } catch (e) { err = e; }
            const envelope = resolveThrownHttpError(err);
            expect(envelope.status).toBe(422);
            expect(envelope.code).toBe('UNMANAGED_INSTALL_UNCOPYABLE');
            expect(err.details.findings.map((f: any) => f.key)).toEqual([key]);
            expect(err.message).toContain(`\`${key}\``);
        });
    }

    it('reads `installModes` and writes it nowhere — the door judges it; the base makes no promise about how it installs', () => {
        const p = plan(crmBody({ installModes: ['managed', 'unmanaged'] }));
        expect(p.baseManifest).not.toHaveProperty('installModes');
        expect(p.items.map((i) => i.key)).not.toContain('installModes');
    });

    it('an empty code container carries no code — `functions: {}` and `plugins: []` refuse nothing', () => {
        const p = plan(crmBody({ functions: {}, plugins: [], objectExtensions: [] }));
        expect(p.items.map((i) => `${i.type}/${i.name}`)).toEqual(['object/crm_lead', 'view/crm_lead_open']);
    });

    it('copies `translations` as one `translation` item per locale, named `<namespace>_<locale>`, bundles merged in order', () => {
        const p = plan(crmBody({
            translations: [
                {
                    en: { objects: { crm_lead: { label: 'Lead', fields: { title: { label: 'Title' } } } } },
                    'zh-CN': { objects: { crm_lead: { label: '线索', fields: { title: { label: '标题' } } } } },
                },
                // A second bundle on one locale: merged leaf by leaf, the later winning.
                { 'zh-CN': { objects: { crm_lead: { fields: { title: { label: '主题' } } } }, messages: { saved: '已保存' } } },
            ],
        }));
        const translations = p.items.filter((i) => i.type === 'translation');
        expect(translations.map((i) => i.name)).toEqual(['crm_en', 'crm_zh_cn']);
        expect(translations.every((i) => i.key === 'translations')).toBe(true);
        expect(translations.find((i) => i.name === 'crm_zh_cn')!.body).toEqual({
            name: 'crm_zh_cn',
            locale: 'zh-CN',
            objects: { crm_lead: { label: '线索', fields: { title: { label: '主题' } } } },
            messages: { saved: '已保存' },
        });
        // After every collection whose items it may name: registry loadOrder.
        expect(p.items.map((i) => i.type).indexOf('translation')).toBeGreaterThan(p.items.map((i) => i.type).indexOf('object'));
    });

    // [#43949] The same conversion is the pair install's (`@objectstack/cloud-connection`),
    // so both doors name a body's translations alike.
    it('answers the conversion itself: one item per locale, every problem reported and no item for it', () => {
        const problems: string[] = [];
        const items = packageTranslationItems([
            { 'zh-CN': { objects: { crm_lead: { label: '线索' } } } },
            { 'zh-CN': { messages: { saved: '已保存' } }, 'x y': { messages: {} } },
        ], 'crm', problems);
        expect(items).toEqual([{
            name: 'crm_zh_cn',
            locale: 'zh-CN',
            body: { name: 'crm_zh_cn', locale: 'zh-CN', objects: { crm_lead: { label: '线索' } }, messages: { saved: '已保存' } },
        }]);
        expect(problems).toEqual([
            "`translations` locale 'x y' names the item \"crm_x y\", which is not a legal metadata item name",
        ]);
    });

    it('names the translation item after the namespace and the locale, in the save door\'s grammar', () => {
        expect(unmanagedTranslationItemName('crm', 'zh-CN')).toBe('crm_zh_cn');
        expect(unmanagedTranslationItemName('crm', 'en')).toBe('crm_en');
        expect(unmanagedTranslationItemName('crm', 'zh-Hant-TW')).toBe('crm_zh_hant_tw');
    });

    it('refuses a `translations` that is not a list of bundles — INVALID_REQUEST / 400, before anything is written', () => {
        for (const translations of [{ en: {} }, ['en'], [{ en: 'Lead' }]]) {
            let err: any;
            try { plan(crmBody({ translations })); } catch (e) { err = e; }
            const envelope = resolveThrownHttpError(err);
            expect(envelope.status).toBe(400);
            expect(envelope.code).toBe('INVALID_REQUEST');
            expect(err.message).toContain('`translations');
        }
    });

    it('refuses a target equal to the source, and one the id declaration refuses — 400, no code minted', () => {
        for (const targetPackageId of ['com.example.crm', 'not-a-reverse-domain-id']) {
            let err: any;
            try { plan(crmBody(), { targetPackageId }); } catch (e) { err = e; }
            const envelope = resolveThrownHttpError(err);
            expect(envelope.status).toBe(400);
            expect(envelope.code).toBe('VALIDATION_ERROR');
            expect(err.message).toContain('targetPackageId');
        }
    });

    it('refuses two items claiming one name, and a name the save door\'s grammar refuses — INVALID_REQUEST / 400', () => {
        for (const objects of [
            [{ name: 'crm_lead', label: 'A' }, { name: 'crm_lead', label: 'B' }],
            [{ name: 'CRM Lead', label: 'A' }],
        ]) {
            let err: any;
            try { plan(crmBody({ objects })); } catch (e) { err = e; }
            const envelope = resolveThrownHttpError(err);
            expect(envelope.status).toBe(400);
            expect(envelope.code).toBe('INVALID_REQUEST');
        }
    });

    // [#43792] An export carries every language of an email template, so the
    // copy takes them all: one item per (name, locale), renamed alike.
    it('takes one email template in two languages as two items, and still refuses one language twice', () => {
        const template = (locale: string, subject: string) =>
            ({ name: 'crm_welcome', label: 'Welcome', locale, subject, bodyHtml: '<p>hi</p>' });
        for (const options of [{}, { targetNamespace: 'sales' }]) {
            const items = plan(crmBody({ emailTemplates: [template('en-US', 'Welcome'), template('zh-CN', 'Huanying')] }), options)
                .items.filter((item) => item.type === 'email_template');
            expect(items.map((item) => item.body.locale), JSON.stringify(options)).toEqual(['en-US', 'zh-CN']);
            expect(new Set(items.map((item) => item.name)).size).toBe(1);
        }
        let err: any;
        try { plan(crmBody({ emailTemplates: [template('zh-CN', 'A'), template('zh-CN', 'B')] })); } catch (e) { err = e; }
        const envelope = resolveThrownHttpError(err);
        expect({ status: envelope.status, code: envelope.code }).toEqual({ status: 400, code: 'INVALID_REQUEST' });
    });
});

/** The vendor's reasons, verbatim — punctuation and all, since the answer quotes them. */
const VIEW_LOCK_REASON = 'Board-pack figures — edit the source package, not this view.';
const OBJECT_LOCK_REASON = 'The lead pipeline reads these fields; edit the source package.';
const PROTECTION = { lock: 'no-overlay', reason: OBJECT_LOCK_REASON, docsUrl: 'https://example.com/crm/locks' };

/**
 * The CRM body with three locks authored on it, in both spellings: the object
 * through the author-facing `protection` block (its type declares one), the
 * view through the `_lock` envelope with a reason and a docs link, the app
 * through `_lock` alone.
 */
function lockedCrmBody(extra: Record<string, unknown> = {}): Record<string, unknown> {
    return crmBody({
        objects: [{
            name: 'crm_lead',
            label: 'Lead',
            sharingModel: 'private',
            fields: { title: { type: 'text', label: 'Title' } },
            protection: PROTECTION,
        }],
        views: [{
            name: 'crm_lead_open',
            label: 'Open leads',
            object: 'crm_lead',
            viewKind: 'list',
            columns: [{ field: 'title', label: 'Title' }],
            _lock: 'full',
            _lockReason: VIEW_LOCK_REASON,
            _lockSource: 'artifact',
            _lockDocsUrl: 'https://example.com/crm/view-lock',
        }],
        apps: [{ name: 'crm', label: 'CRM', _lock: 'no-delete' }],
        ...extra,
    });
}

/** The keys of either lock spelling a copied body must not carry. */
const LOCK_KEYS = ['_lock', '_lockReason', '_lockSource', '_lockDocsUrl', 'protection'];

/** The lock a MANAGED install binds for these lock keys — the loader's own translation, the oracle. */
function managedBinding(keys: Record<string, unknown>): { lock: unknown; reason: unknown } {
    const scratch = structuredClone(keys);
    applyProtection(scratch, { packageId: 'com.example.crm' });
    return { lock: scratch._lock, reason: scratch._lockReason };
}

describe('stripUnmanagedImportLock — the package\'s lock is not copied, in either spelling (ADR-0010)', () => {
    it('drops the `_lock` envelope — `_lockDocsUrl` included — and names the lock with the package\'s reason verbatim', () => {
        const body = {
            name: 'crm_lead_open', label: 'Open',
            _lock: 'full', _lockReason: VIEW_LOCK_REASON, _lockSource: 'package', _lockDocsUrl: 'https://example.com/why',
        };
        const out = stripUnmanagedImportLock('view', 'crm_lead_open', body);
        expect(out.body).toEqual({ name: 'crm_lead_open', label: 'Open' });
        expect(out.stripped).toEqual({ type: 'view', name: 'crm_lead_open', lock: 'full', reason: VIEW_LOCK_REASON });
        // The package's body is not mutated: the plan hands on a new one.
        expect(body._lock).toBe('full');
    });

    it('names a lock the package gave no reason for without a `reason`', () => {
        const out = stripUnmanagedImportLock('app', 'crm', { name: 'crm', _lock: 'no-delete' });
        expect(out.body).toEqual({ name: 'crm' });
        expect(out.stripped).toEqual({ type: 'app', name: 'crm', lock: 'no-delete' });
    });

    it('drops a `protection` block on a type that declares one — its `docsUrl` with it — and names its lock and reason', () => {
        const body = { name: 'crm_lead', label: 'Lead', protection: PROTECTION };
        const out = stripUnmanagedImportLock('object', 'crm_lead', body, protectionDeclarationOf('object'));
        expect(out.body).toEqual({ name: 'crm_lead', label: 'Lead' });
        expect(out.stripped).toEqual({ type: 'object', name: 'crm_lead', lock: 'no-overlay', reason: OBJECT_LOCK_REASON });
        expect(body.protection).toBe(PROTECTION);
    });

    it('both spellings on one item: ONE entry, the lock a managed install binds — measured on the loader\'s translation', () => {
        // The pair a managed install sees: `applyProtection` writes the
        // block's `lock` and `reason` over the envelope's. Measured here, not
        // assumed — the strip reports exactly what this oracle binds.
        const keys = { _lock: 'full', _lockReason: VIEW_LOCK_REASON, protection: { lock: 'no-delete', reason: OBJECT_LOCK_REASON } };
        expect(managedBinding(keys)).toEqual({ lock: 'no-delete', reason: OBJECT_LOCK_REASON });
        const out = stripUnmanagedImportLock('view', 'crm_lead_open', { name: 'crm_lead_open', ...keys }, protectionDeclarationOf('view'));
        expect(out.body).toEqual({ name: 'crm_lead_open' });
        expect(out.stripped).toEqual({ type: 'view', name: 'crm_lead_open', ...managedBinding(keys) });
    });

    it('`none` declares no lock, in either spelling: the keys go, and nothing is named', () => {
        expect(stripUnmanagedImportLock('app', 'crm', { name: 'crm', _lock: 'none', _lockReason: 'nothing to explain' }))
            .toEqual({ body: { name: 'crm' } });
        expect(stripUnmanagedImportLock(
            'app', 'crm', { name: 'crm', _lock: 'full', protection: { lock: 'none', reason: 'open on purpose' } }, protectionDeclarationOf('app'),
        )).toEqual({ body: { name: 'crm' } });
    });

    it('an item that carries no lock is handed on as the SAME body, and nothing is named', () => {
        const body = { name: 'crm', label: 'CRM' };
        const out = stripUnmanagedImportLock('app', 'crm', body, protectionDeclarationOf('app'));
        expect(out.body).toBe(body);
        expect(out.stripped).toBeUndefined();
    });

    it('a lock either spelling\'s declaration refuses is handed on untouched, for the save door to judge', () => {
        for (const body of [
            { name: 'crm', _lock: 'locked' },
            { name: 'crm', _lock: 'full', _lockReason: 42 },
            { name: 'crm', _lock: 'full', _lockSource: 'vendor' },
            { name: 'crm', _lock: 'full', _lockDocsUrl: 7 },
            { name: 'crm', protection: { lock: 'full' } },
            { name: 'crm', protection: { lock: 'sealed', reason: 'r' } },
        ]) {
            const out = stripUnmanagedImportLock('app', 'crm', body, protectionDeclarationOf('app'));
            expect(out.body).toBe(body);
            expect(out.stripped).toBeUndefined();
        }
    });

    it('a `protection` block on a type that declares none stays where it is — the save door refuses it as before', () => {
        expect(protectionDeclarationOf('page')).toBeUndefined();
        const out = stripUnmanagedImportLock(
            'page', 'crm_page', { name: 'crm_page', _lock: 'full', protection: PROTECTION }, protectionDeclarationOf('page'),
        );
        // The envelope still goes; the block, which the type does not declare, is the door's to refuse.
        expect(out.body).toEqual({ name: 'crm_page', protection: PROTECTION });
        expect(out.stripped).toEqual({ type: 'page', name: 'crm_page', lock: 'full' });
    });
});

describe('overlaySchemaDeclaredKey — which types declare `protection`, asked of the save door\'s own schema', () => {
    /** Whether the type's schema answers a bare `protection` block with an unrecognized-key refusal. */
    function refusesProtection(type: string): boolean {
        const result = getMetadataTypeSchema(type)!.safeParse({ protection: PROTECTION });
        const names = (issues: any[]): boolean => issues.some((issue) =>
            (issue.code === 'unrecognized_keys' && issue.path.length === 0 && issue.keys.includes('protection'))
            || (Array.isArray(issue.errors) && issue.errors.some((branch: any[]) => names(branch))));
        return !result.success && names(result.error.issues);
    }
    const types = listMetadataTypeSchemaTypes();

    it('every registered type is answered, and the answer never contradicts the schema\'s own verdict', () => {
        const declaring = types.filter((type) => overlaySchemaDeclaredKey(type, 'protection') !== undefined);
        // A population floor, so a walk that read nothing cannot pass.
        expect(declaring.length).toBeGreaterThanOrEqual(10);
        for (const type of types) {
            if (overlaySchemaDeclaredKey(type, 'protection') !== undefined) {
                expect(refusesProtection(type), `${type} is answered as declaring \`protection\` but refuses it`).toBe(false);
            }
            if (refusesProtection(type)) {
                expect(overlaySchemaDeclaredKey(type, 'protection'), `${type} refuses \`protection\` but is answered as declaring it`).toBeUndefined();
            }
        }
    });

    it('the three types measured refusing the block answer `undefined`; types that declare it answer its schema', () => {
        for (const type of ['action', 'hook', 'page']) {
            expect(refusesProtection(type)).toBe(true);
            expect(overlaySchemaDeclaredKey(type, 'protection')).toBeUndefined();
        }
        for (const type of ['object', 'view', 'app', 'dashboard', 'dataset']) {
            expect(overlaySchemaDeclaredKey(type, 'protection')?.safeParse(PROTECTION).success).toBe(true);
        }
    });
});

describe('planUnmanagedImport — the locks it strips', () => {
    it('plans every item without its lock in either spelling, and lists each lock in write order', () => {
        const p = plan(lockedCrmBody());
        expect(p.items.map((i) => `${i.type}/${i.name}`)).toEqual(['object/crm_lead', 'view/crm_lead_open', 'app/crm']);
        for (const item of p.items) {
            expect(Object.keys(item.body).filter((key) => LOCK_KEYS.includes(key))).toEqual([]);
        }
        expect(p.strippedLocks).toEqual([
            { type: 'object', name: 'crm_lead', lock: 'no-overlay', reason: OBJECT_LOCK_REASON },
            { type: 'view', name: 'crm_lead_open', lock: 'full', reason: VIEW_LOCK_REASON },
            { type: 'app', name: 'crm', lock: 'no-delete' },
        ]);
    });

    it('a package that locks nothing lists nothing', () => {
        expect(plan(crmBody()).strippedLocks).toEqual([]);
    });

    it('a package-level `metadataDefaults` lock never reaches the import: no package body declares the key, so it is refused', () => {
        // ADR-0010 §3.2 designs a package-wide default lock the loader would
        // resolve into each item's `_lock`. No schema declares
        // `metadataDefaults` today, so a body carrying it is refused whole. If
        // the key is ever declared (and classified for this import), this pin
        // reddens: a lock resolved from it must then be stripped too.
        let err: any;
        try { plan(crmBody({ metadataDefaults: { lock: 'full', lockReason: 'Vendor default' } })); } catch (e) { err = e; }
        const envelope = resolveThrownHttpError(err);
        expect(envelope.status).toBe(422);
        expect(envelope.code).toBe('UNMANAGED_INSTALL_UNCOPYABLE');
        expect(err.details.findings.map((f: any) => f.key)).toEqual(['metadataDefaults']);
    });
});

describe('importUnmanagedPackage — the verb', () => {
    it('copies every item into a NEW base: package_id = the base, no organization column, nothing under the source id', async () => {
        const { protocol, table, packages } = makeProtocol();
        const result = await protocol.importUnmanagedPackage({ manifest: crmBody() });

        expect(ImportUnmanagedPackageResponseSchema.parse(result)).toEqual(result);
        expect(result).toEqual({
            sourcePackageId: 'com.example.crm',
            sourceVersion: '4.0.0',
            targetPackageId: 'com.example.crm-copy',
            namespace: 'crm',
            copiedCount: 2,
            copied: [{ type: 'object', name: 'crm_lead' }, { type: 'view', name: 'crm_lead_open' }],
            // The package locks nothing, so the copy dropped nothing.
            strippedLocks: [],
        });
        const rows = table('sys_metadata').map((r) => `${r.type}/${r.name}@${r.package_id}|org=${'organization_id' in r}|${r.state}`);
        expect(rows.sort()).toEqual([
            'object/crm_lead@com.example.crm-copy|org=false|active',
            'view/crm_lead_open@com.example.crm-copy|org=false|active',
        ]);
        // The base: scope-less (writable), the source namespace, a new id.
        expect(packages.get('com.example.crm-copy')?.manifest).toMatchObject({ id: 'com.example.crm-copy', namespace: 'crm' });
        expect(packages.get('com.example.crm-copy')?.manifest).not.toHaveProperty('scope');
        expect(packages.has('com.example.crm')).toBe(false);
    });

    it('copies the translation bundles into the base as `translation` rows — environment translations, reloaded at every boot', async () => {
        const { protocol, table } = makeProtocol();
        const result = await protocol.importUnmanagedPackage({
            manifest: crmBody({
                translations: [{ 'zh-CN': { objects: { crm_lead: { label: '线索' } } } }],
            }),
        });
        expect(result.copied).toContainEqual({ type: 'translation', name: 'crm_zh_cn' });
        const row = table('sys_metadata').find((r) => r.type === 'translation' && r.name === 'crm_zh_cn' && r.state === 'active');
        expect(row).toBeDefined();
        expect({ package_id: row!.package_id, organization: 'organization_id' in row! })
            .toEqual({ package_id: 'com.example.crm-copy', organization: false });
        expect(JSON.parse(row!.metadata)).toMatchObject({ locale: 'zh-CN', objects: { crm_lead: { label: '线索' } } });
    });

    it('creates the copied object\'s table through the save door', async () => {
        const { protocol, ddl } = makeProtocol();
        await protocol.importUnmanagedPackage({ manifest: crmBody() });
        expect(ddl).toContain('sync crm_lead');
    });

    it('hands the registry every copied item stamped `_provenance: \'org\'` — environment metadata, not package content', async () => {
        const { protocol, registered, objects } = makeProtocol();
        await protocol.importUnmanagedPackage({ manifest: crmBody() });
        // A view is served from its registry item…
        const view = registered.filter((r) => r.type === 'view' && r.item?.name === 'crm_lead_open');
        expect(view.length).toBeGreaterThan(0);
        for (const r of view) expect(r.item._provenance).toBe('org');
        // …an object from its registered schema, under the BASE, never the source.
        const object = objects.filter((o) => o.item?.name === 'crm_lead');
        expect(object.length).toBeGreaterThan(0);
        for (const o of object) {
            expect(o.item._provenance).toBe('org');
            expect(o.packageId).toBe('com.example.crm-copy');
        }
    });

    it('lets the next save edit a copied item — editable shown by a write, not by a flag', async () => {
        const { protocol, table } = makeProtocol();
        await protocol.importUnmanagedPackage({ manifest: crmBody() });

        // Editable, shown by a write.
        const edited = await protocol.saveMetaItem({
            type: 'view',
            name: 'crm_lead_open',
            packageId: 'com.example.crm-copy',
            item: {
                name: 'crm_lead_open',
                label: 'Open leads (edited)',
                object: 'crm_lead',
                viewKind: 'list',
                columns: [{ field: 'title', label: 'Title' }],
            },
        });
        expect(edited.success).toBe(true);
        const row = table('sys_metadata').find((r) => r.type === 'view' && r.name === 'crm_lead_open' && r.state === 'active');
        expect(JSON.parse(row!.metadata).label).toBe('Open leads (edited)');

        // …and the object, the type a MANAGED package seals against every edit.
        const object = await protocol.saveMetaItem({
            type: 'object',
            name: 'crm_lead',
            packageId: 'com.example.crm-copy',
            item: {
                name: 'crm_lead',
                label: 'Lead',
                sharingModel: 'private',
                fields: { title: { type: 'text', label: 'Title' }, source: { type: 'text', label: 'Source' } },
            },
        });
        expect(object.success).toBe(true);
        const objectRow = table('sys_metadata').find((r) => r.type === 'object' && r.name === 'crm_lead' && r.state === 'active');
        expect(Object.keys(JSON.parse(objectRow!.metadata).fields)).toEqual(['title', 'source']);
    });

    it('names each lock it dropped, in write order, with the package\'s reason verbatim — under the answer\'s declaration', async () => {
        const { protocol } = makeProtocol();
        const result = await protocol.importUnmanagedPackage({ manifest: lockedCrmBody() });
        expect(ImportUnmanagedPackageResponseSchema.parse(result)).toEqual(result);
        expect(result.strippedLocks).toEqual([
            { type: 'object', name: 'crm_lead', lock: 'no-overlay', reason: OBJECT_LOCK_REASON },
            { type: 'view', name: 'crm_lead_open', lock: 'full', reason: VIEW_LOCK_REASON },
            { type: 'app', name: 'crm', lock: 'no-delete' },
        ]);
    });

    it('writes no copied row with a lock key, in either spelling — `_lockDocsUrl` and the `protection` block included', async () => {
        const { protocol, table } = makeProtocol();
        await protocol.importUnmanagedPackage({ manifest: lockedCrmBody() });
        const rows = table('sys_metadata').filter((r) => r.package_id === 'com.example.crm-copy');
        expect(rows.map((r) => `${r.type}/${r.name}`).sort()).toEqual(['app/crm', 'object/crm_lead', 'view/crm_lead_open']);
        const lockKeys = rows.flatMap((r) => Object.keys(JSON.parse(r.metadata))
            .filter((key) => LOCK_KEYS.includes(key))
            .map((key) => `${r.type}/${r.name}.${key}`));
        expect(lockKeys).toEqual([]);
    });

    it('the next save edits the copy of the item the package locked `full` — the save door admits it', async () => {
        const { protocol, table } = makeProtocol();
        await protocol.importUnmanagedPackage({ manifest: lockedCrmBody() });
        const edited = await protocol.saveMetaItem({
            type: 'view',
            name: 'crm_lead_open',
            packageId: 'com.example.crm-copy',
            item: {
                name: 'crm_lead_open',
                label: 'Open leads (edited)',
                object: 'crm_lead',
                viewKind: 'list',
                columns: [{ field: 'title', label: 'Title' }],
            },
        });
        expect(edited.success).toBe(true);
        const row = table('sys_metadata').find((r) => r.type === 'view' && r.name === 'crm_lead_open' && r.state === 'active');
        expect(JSON.parse(row!.metadata).label).toBe('Open leads (edited)');
    });

    it('the copy of the item the package locked `no-delete` deletes', async () => {
        const { protocol } = makeProtocol();
        await protocol.importUnmanagedPackage({ manifest: lockedCrmBody() });
        const removed = await protocol.deleteMetaItem({ type: 'app', name: 'crm' });
        expect(removed.success).toBe(true);
    });

    it('a `protection` block on a type that declares none is still refused by the save door — INVALID_METADATA / 422, rolled back', async () => {
        const { protocol, packages, table } = makeProtocol();
        const err = await refusalOf(() => protocol.importUnmanagedPackage({
            manifest: crmBody({ pages: [{ name: 'crm_page', label: 'Page', type: 'app', regions: [], protection: PROTECTION }] }),
        }));
        const envelope = resolveThrownHttpError(err);
        expect(envelope.status).toBe(422);
        expect(envelope.code).toBe('INVALID_METADATA');
        expect(err.message).toContain("page 'crm_page' could not be written");
        expect(err.message).toContain('`protection`');
        expect(packages.size).toBe(0);
        expect(table('sys_metadata').filter((r) => r.package_id === 'com.example.crm-copy')).toEqual([]);
    });

    it('a lock family the spec refuses is not stripped: the save door refuses that item as before — INVALID_METADATA / 422, rolled back', async () => {
        const { protocol, packages, table } = makeProtocol();
        const err = await refusalOf(() => protocol.importUnmanagedPackage({
            manifest: crmBody({ apps: [{ name: 'crm', label: 'CRM', _lock: 'locked' }] }),
        }));
        const envelope = resolveThrownHttpError(err);
        expect(envelope.status).toBe(422);
        expect(envelope.code).toBe('INVALID_METADATA');
        expect(err.message).toContain("app 'crm' could not be written");
        expect(err.message).toContain('_lock');
        expect(packages.size).toBe(0);
        expect(table('sys_metadata').filter((r) => r.package_id === 'com.example.crm-copy')).toEqual([]);
    });

    for (const posture of ['isolated', 'nonsense']) {
        it(`refuses on a requested '${posture}' posture with UNMANAGED_INSTALL_WALLED_POSTURE / 409 and ZERO writes`, async () => {
            process.env.OS_TENANCY_POSTURE = posture;
            const { protocol, writes, packages } = makeProtocol();
            const err = await refusalOf(() => protocol.importUnmanagedPackage({ manifest: crmBody() }));
            const envelope = resolveThrownHttpError(err);
            expect(envelope.status).toBe(409);
            expect(envelope.code).toBe('UNMANAGED_INSTALL_WALLED_POSTURE');
            expect(err.details.posture).toBe(posture === 'nonsense' ? 'unrecognised' : posture);
            expect(writes).toEqual([]);
            expect(packages.size).toBe(0);
        });
    }

    it('the lit control: the same body under a requested `single` posture imports', async () => {
        process.env.OS_TENANCY_POSTURE = 'single';
        const { protocol } = makeProtocol();
        const result = await protocol.importUnmanagedPackage({ manifest: crmBody() });
        expect(result.copiedCount).toBe(2);
    });

    it('refuses a runtime-uncreatable type before any write — and the OS_METADATA_WRITABLE hatch does not open it', async () => {
        process.env.OS_METADATA_WRITABLE = 'queue';
        resetEnvWritableMetadataTypes();
        const { protocol, writes, packages } = makeProtocol();
        const err = await refusalOf(() => protocol.importUnmanagedPackage({
            manifest: crmBody({ queues: [{ name: 'crm_support', label: 'Support' }] }),
        }));
        const envelope = resolveThrownHttpError(err);
        expect(envelope.status).toBe(422);
        expect(envelope.code).toBe('UNMANAGED_INSTALL_UNCOPYABLE');
        expect(writes).toEqual([]);
        expect(packages.size).toBe(0);
    });

    it('refuses a collision with an environment row before the base is created', async () => {
        const { protocol, table, packages } = makeProtocol();
        table('sys_metadata').push({
            id: 'existing', type: 'object', name: 'crm_lead', organization_id: null,
            package_id: 'com.example.studio', state: 'active', metadata: '{}',
        });
        const err = await refusalOf(() => protocol.importUnmanagedPackage({ manifest: crmBody() }));
        const envelope = resolveThrownHttpError(err);
        expect(envelope.status).toBe(409);
        expect(envelope.code).toBe('RESOURCE_CONFLICT');
        expect(err.details.collisions).toEqual([
            { type: 'object', name: 'crm_lead', heldBy: "an environment item of package 'com.example.studio'" },
        ]);
        expect(packages.size).toBe(0);
        expect(table('sys_metadata')).toHaveLength(1);
    });

    it('refuses a name a managed package ships before the base is created', async () => {
        const { protocol, packages } = makeProtocol({
            artifacts: [{ type: 'view', name: 'crm_lead_open', packageId: 'com.example.other' }],
        });
        const err = await refusalOf(() => protocol.importUnmanagedPackage({ manifest: crmBody() }));
        expect(resolveThrownHttpError(err).code).toBe('RESOURCE_CONFLICT');
        expect(err.details.collisions).toEqual([
            { type: 'view', name: 'crm_lead_open', heldBy: 'shipped by a managed package' },
        ]);
        expect(packages.size).toBe(0);
    });

    it('refuses an owned namespace — a managed install of the same package included — before the base is created', async () => {
        const { protocol, packages, writes } = makeProtocol({ owners: { crm: ['com.example.crm'] } });
        const err = await refusalOf(() => protocol.importUnmanagedPackage({ manifest: crmBody() }));
        expect(resolveThrownHttpError(err).code).toBe('RESOURCE_CONFLICT');
        expect(err.details).toEqual({ namespace: 'crm', owners: ['com.example.crm'] });
        expect(packages.size).toBe(0);
        expect(writes).toEqual([]);
    });

    it('refuses a target id that names an installed package — never into an existing base', async () => {
        const { protocol, engine, writes } = makeProtocol();
        engine.registry.installPackage({ id: 'com.example.mine', name: 'Mine' }, 'code');
        const err = await refusalOf(() => protocol.importUnmanagedPackage({
            manifest: crmBody(), targetPackageId: 'com.example.mine',
        }));
        expect(resolveThrownHttpError(err).code).toBe('RESOURCE_CONFLICT');
        expect(writes).toEqual([]);
    });

    it('refuses a package built for another protocol major before the base exists (ADR-0087 D1)', async () => {
        const { protocol, writes, packages } = makeProtocol();
        const err = await refusalOf(() => protocol.importUnmanagedPackage({
            manifest: crmBody({ engines: { protocol: '^1' } }),
        }));
        const envelope = resolveThrownHttpError(err);
        expect(envelope.status).toBe(422);
        expect(envelope.code).toBe('OS_PROTOCOL_INCOMPATIBLE');
        expect(writes).toEqual([]);
        expect(packages.size).toBe(0);
    });

    it('refuses a package that asks for a newer platform release before the base exists (#47767)', async () => {
        const { protocol, writes, packages } = makeProtocol();
        const err = await refusalOf(() => protocol.importUnmanagedPackage({
            manifest: crmBody({ engines: { platform: '>=999.1', protocol: '*' } }),
        }));
        const envelope = resolveThrownHttpError(err);
        expect(envelope.status).toBe(422);
        expect(envelope.code).toBe('OS_PLATFORM_INCOMPATIBLE');
        expect(writes).toEqual([]);
        expect(packages.size).toBe(0);
    });

    it('refuses a request key its published declaration does not declare — 400, nothing written', async () => {
        const { protocol, writes } = makeProtocol();
        const err = await refusalOf(() => protocol.importUnmanagedPackage({ manifest: crmBody(), installMode: 'unmanaged' }));
        const envelope = resolveThrownHttpError(err);
        expect(envelope.status).toBe(400);
        expect(envelope.code).toBe('VALIDATION_ERROR');
        expect(writes).toEqual([]);
    });

    describe('the rollback sentence says why an item was refused', () => {
        const MESSAGE = 'the server cannot open or create the file this setting names';
        const thrownWith = async (refusal: Record<string, unknown>, message = '1 issue(s) found.') => {
            const { protocol } = makeProtocol();
            protocol.registerAuthoringGate('view', () => { throw Object.assign(new Error(message), refusal); });
            return refusalOf(() => protocol.importUnmanagedPackage({ manifest: crmBody() }));
        };
        const refusedWith = async (...of: Parameters<typeof thrownWith>): Promise<string> => String((await thrownWith(...of)).message);
        const issue = { path: 'config.filename', message: MESSAGE, code: 'custom' };

        it('a refusal that only counts its issues is quoted with the first one, its setting and its reason', async () => {
            expect(await refusedWith({ code: 'X_REFUSED', status: 400, issues: [issue] })).toContain(`found: config.filename: ${MESSAGE}. `);
            expect(await refusedWith({ code: 'X_REFUSED', status: 400, issues: [issue, issue, issue] })).toContain(`${MESSAGE} (and 2 more). `);
        });

        it('a refusal that says it already is not told twice, and a fault keeps its issues to the server log', async () => {
            const told = await refusedWith({ code: 'X_REFUSED', status: 400, issues: [issue] }, `config.filename: ${MESSAGE}`);
            expect(told.split(MESSAGE)).toHaveLength(2);
            const withStop = { ...issue, message: `${MESSAGE}.` };
            const stopped = await refusedWith({ code: 'X_REFUSED', status: 400, issues: [withStop] }, `config.filename: ${MESSAGE}.`);
            expect(stopped.split(MESSAGE)).toHaveLength(2);
            expect(await refusedWith({ status: 500, issues: [issue] })).not.toContain(MESSAGE);
        });

        it('the error carries the issues of a declared refusal, and none of a fault', async () => {
            expect((await thrownWith({ code: 'X_REFUSED', status: 400, issues: [issue] })).issues).toEqual([issue]);
            expect(await thrownWith({ status: 500, issues: [issue] })).not.toHaveProperty('issues');
            expect(await thrownWith({ issues: [issue] })).not.toHaveProperty('issues');
        });
    });

    it('a write that fails mid-copy deletes the base: no package record, no row, the item\'s own refusal thrown', async () => {
        const { protocol, table, packages, ddl } = makeProtocol();
        const err = await refusalOf(() => protocol.importUnmanagedPackage({
            // The second item is a view the save door refuses: it names no columns.
            manifest: crmBody({ views: [{ name: 'crm_lead_bad', label: 'Bad', object: 'crm_lead', viewKind: 'list' }] }),
        }));
        // The save door's own refusal, code and status kept: a spec-invalid body.
        const envelope = resolveThrownHttpError(err);
        expect(envelope.status).toBe(422);
        expect(envelope.code).toBe('INVALID_METADATA');
        expect(err.message).toContain("view 'crm_lead_bad' could not be written");
        expect(err.message).toContain("the new base 'com.example.crm-copy' was removed");
        expect(err.details).toEqual({
            failedItem: { type: 'view', name: 'crm_lead_bad' },
            copiedBeforeFailure: 1,
            rolledBack: true,
        });
        expect(packages.size).toBe(0);
        expect(table('sys_metadata').filter((r) => r.package_id === 'com.example.crm-copy')).toEqual([]);
        // The object the copy created had its table made, then dropped by the rollback.
        expect(ddl).toEqual(expect.arrayContaining(['sync crm_lead', 'drop crm_lead']));
    });
});

/**
 * [#30794] Rename-on-install: a `targetNamespace` copies the package under a
 * namespace of its own, through the duplicate's own rename engine
 * (`package-namespace-rename.ts`), after the view containers are expanded.
 */
function renamableBody(extra: Record<string, unknown> = {}): Record<string, unknown> {
    return crmBody({
        objects: [
            {
                name: 'crm_account',
                label: 'Account',
                sharingModel: 'private',
                description: 'Every crm_lead belongs to one.',
                fields: { title: { type: 'text', label: 'Title' } },
            },
            {
                name: 'crm_lead',
                label: 'Lead',
                sharingModel: 'private',
                fields: {
                    title: { type: 'text', label: 'Title' },
                    account: { type: 'lookup', label: 'Account', reference: 'crm_account' },
                },
            },
        ],
        views: [
            {
                name: 'crm_lead_open',
                label: 'Open leads',
                object: 'crm_lead',
                viewKind: 'list',
                columns: [{ field: 'title', label: 'Title' }],
            },
            // A container: named by the object it binds, expanding into `crm_account.<key>` names.
            { object: 'crm_account', list: { label: 'All', columns: [{ field: 'title' }] } },
        ],
        translations: [{ 'zh-CN': { objects: { crm_lead: { label: '线索' }, crm_account: { label: '客户' } } } }],
        ...extra,
    });
}

describe('planUnmanagedImport — `targetNamespace`, the rename-on-install (#30794)', () => {
    it('renames every object, view item, container and its expansion, and translation into the target namespace', () => {
        const p = plan(renamableBody(), { targetNamespace: 'acme' });
        expect(p.namespace).toBe('acme');
        expect(p.sourceNamespace).toBe('crm');
        expect(p.baseManifest).toMatchObject({ namespace: 'acme' });
        expect(p.items.map((i) => `${i.type}/${i.sourceName} -> ${i.name}`)).toEqual([
            'object/crm_account -> acme_account',
            'object/crm_lead -> acme_lead',
            'view/crm_lead_open -> acme_lead_open',
            'view/crm_account -> acme_account',
            'translation/crm_zh_cn -> acme_zh_cn',
        ]);
        // The translation item is named for the target namespace, as an import into it names it.
        expect(p.items.find((i) => i.type === 'translation')!.name).toBe(unmanagedTranslationItemName('acme', 'zh-CN'));
        // The container's expansion takes its object's copy name: what the save door expands the renamed container into.
        const container = p.items.find((i) => i.type === 'view' && i.name === 'acme_account')!;
        expect(container.expands.length).toBeGreaterThan(0);
        expect(container.expands.every((name) => name.startsWith('acme_account.'))).toBe(true);
        // Bodies are rewritten by the verb after conversion; the plan carries the engine for it.
        expect(p.rename?.objectRenames).toEqual(new Map([['crm_account', 'acme_account'], ['crm_lead', 'acme_lead']]));
    });

    it('absent, the copy keeps the source namespace exactly as before; the source\'s own namespace named is no rename', () => {
        for (const extra of [{}, { targetNamespace: 'crm' }]) {
            const p = plan(renamableBody(), extra);
            expect(p.namespace).toBe('crm');
            expect(p.sourceNamespace).toBe('crm');
            expect(p).not.toHaveProperty('rename');
            expect(p.items.every((i) => i.sourceName === undefined)).toBe(true);
            expect(p.items.map((i) => i.name)).toEqual(['crm_account', 'crm_lead', 'crm_lead_open', 'crm_account', 'crm_zh_cn']);
        }
    });

    it('refuses a value the namespace declaration refuses — INVALID_REQUEST / 400, naming `targetNamespace`, never sanitised', () => {
        for (const targetNamespace of ['Acme', 'a', 'my-ns', '1acme', 'acme_namespace_too_long']) {
            const err = (() => { try { plan(renamableBody(), { targetNamespace }); } catch (e) { return e as any; } })();
            const envelope = resolveThrownHttpError(err);
            expect([envelope.status, envelope.code]).toEqual([400, 'INVALID_REQUEST']);
            expect(err.details).toEqual({ targetNamespace });
            expect(err.message).toContain(`Invalid package namespace '${targetNamespace}' on \`targetNamespace\``);
        }
    });

    it('refuses a platform-reserved namespace — `base`, `system`, `sys` — INVALID_REQUEST / 400, naming `targetNamespace`', () => {
        for (const targetNamespace of ['base', 'system', 'sys']) {
            const err = (() => { try { plan(renamableBody(), { targetNamespace }); } catch (e) { return e as any; } })();
            const envelope = resolveThrownHttpError(err);
            expect([envelope.status, envelope.code]).toEqual([400, 'INVALID_REQUEST']);
            expect(err.details).toEqual({ targetNamespace });
            expect(err.message).toContain(`\`targetNamespace\` '${targetNamespace}' is a platform-reserved namespace`);
        }
    });

    it('refuses an object whose copy name another object\'s copy claims — INVALID_REQUEST / 400, naming it', () => {
        // `lead` lacks the prefix, so its copy is `acme_lead`, which `crm_lead`'s copy already takes.
        // Namespace-less (`crm` derived from the id): under a declared `crm` the bare
        // name is refused first, as the declared prefix rule refuses it.
        const body = renamableBody();
        delete body.namespace;
        (body.objects as unknown[]).push({ name: 'lead', label: 'Bare', sharingModel: 'private', fields: {} });
        const err = (() => { try { plan(body, { targetNamespace: 'acme' }); } catch (e) { return e as any; } })();
        const envelope = resolveThrownHttpError(err);
        expect([envelope.status, envelope.code]).toEqual([400, 'INVALID_REQUEST']);
        expect(err.details.targetNamespace).toBe('acme');
        expect(err.details.refused.map((r: any) => `${r.type}/${r.name}`)).toEqual(['object/lead']);
        expect(err.details.refused[0].reason).toContain("'acme_lead' is already the copy name of object 'crm_lead'");
        expect(err.details.refused[0].reason).toContain('then install again');
    });

    it('refuses an object whose copy name exceeds the storage identifier limit of its table — naming it', () => {
        // 59 characters under `crm`; 75 under the 19-character `acme_long_namespace`.
        const long = `crm_${'x'.repeat(55)}`;
        const body = renamableBody();
        (body.objects as unknown[]).push({ name: long, label: 'Long', sharingModel: 'private', fields: {} });
        expect(plan(body).items.some((i) => i.name === long)).toBe(true);
        const err = (() => { try { plan(body, { targetNamespace: 'acme_long_namespace' }); } catch (e) { return e as any; } })();
        const envelope = resolveThrownHttpError(err);
        expect([envelope.status, envelope.code]).toEqual([400, 'INVALID_REQUEST']);
        expect(err.details.refused.map((r: any) => `${r.type}/${r.name}`)).toEqual([`object/${long}`]);
        expect(err.details.refused[0].reason).toContain('63-character storage identifier limit');
    });

    it('refuses an item whose copy name exceeds the column that stores an item name — naming it', () => {
        const key = 'k'.repeat(240);
        const body = renamableBody({
            views: [{ name: `crm_lead.${key}`, label: 'Long', object: 'crm_lead', viewKind: 'list', columns: [{ field: 'title' }] }],
        });
        expect(`crm_lead.${key}`.length).toBeLessThanOrEqual(255);
        const err = (() => { try { plan(body, { targetNamespace: 'acme_long_namespace' }); } catch (e) { return e as any; } })();
        const envelope = resolveThrownHttpError(err);
        expect([envelope.status, envelope.code]).toEqual([400, 'INVALID_REQUEST']);
        expect(err.details.refused.map((r: any) => `${r.type}/${r.name}`)).toEqual([`view/crm_lead.${key}`]);
        expect(err.details.refused[0].reason).toContain('255-character limit of the column that stores an item name');
    });

    it('refuses a container whose expanded copy name exceeds that column — naming the expanded view', () => {
        const key = 'k'.repeat(240);
        const body = renamableBody({
            views: [{ object: 'crm_lead', listViews: { [key]: { label: 'Long', columns: [{ field: 'title' }] } } }],
        });
        const container = plan(body).items.find((i) => i.type === 'view')!;
        expect(container.expands).toContain(`crm_lead.${key}`);
        const err = (() => { try { plan(body, { targetNamespace: 'acme_long_namespace' }); } catch (e) { return e as any; } })();
        expect(err.details.refused.map((r: any) => `${r.type}/${r.name}`)).toEqual([`view/crm_lead.${key}`]);
    });
});

describe('importUnmanagedPackage — `targetNamespace` (#30794)', () => {
    it('copies under the target namespace: every name, every reference, the base, and the source namespace on the answer', async () => {
        const { protocol, table, packages } = makeProtocol();
        const result = await protocol.importUnmanagedPackage({ manifest: renamableBody(), targetNamespace: 'acme' });

        expect(ImportUnmanagedPackageResponseSchema.parse(result)).toEqual(result);
        expect(result).toMatchObject({ namespace: 'acme', sourceNamespace: 'crm', targetPackageId: 'com.example.crm-copy' });
        const active = table('sys_metadata').filter((r) => r.state === 'active');
        expect(active.map((r) => `${r.type}/${r.name}@${r.package_id}`).sort()).toEqual([
            'object/acme_account@com.example.crm-copy',
            'object/acme_lead@com.example.crm-copy',
            'translation/acme_zh_cn@com.example.crm-copy',
            'view/acme_account@com.example.crm-copy',
            'view/acme_lead_open@com.example.crm-copy',
        ]);
        const body = (type: string, name: string) => JSON.parse(active.find((r) => r.type === type && r.name === name)!.metadata);
        expect(body('object', 'acme_lead').fields.account.reference).toBe('acme_account');
        // Free text names the renamed object as a whole identifier.
        expect(body('object', 'acme_account').description).toBe('Every acme_lead belongs to one.');
        expect(body('view', 'acme_lead_open')).toMatchObject({ name: 'acme_lead_open', object: 'acme_lead' });
        // The translation's object keys follow the renamed objects.
        expect(body('translation', 'acme_zh_cn')).toMatchObject({
            name: 'acme_zh_cn', locale: 'zh-CN', objects: { acme_lead: { label: '线索' }, acme_account: { label: '客户' } },
        });
        expect(packages.get('com.example.crm-copy')?.manifest).toMatchObject({ namespace: 'acme' });
        // Nothing is left under a source name.
        expect(active.some((r) => String(r.name).startsWith('crm_'))).toBe(false);
    });

    it('the copy kept under the source namespace answers no `sourceNamespace` — the answer\'s key set unchanged', async () => {
        const { protocol } = makeProtocol();
        const result = await protocol.importUnmanagedPackage({ manifest: renamableBody() });
        expect(result.namespace).toBe('crm');
        expect(result).not.toHaveProperty('sourceNamespace');
    });

    it('judges collisions on the RENAMED names: a row holding the copy name refuses (409); the source name does not', async () => {
        const held = { id: 'held', type: 'object', organization_id: null, package_id: 'com.example.studio', state: 'active', metadata: '{}' };
        {
            const { protocol, table, packages } = makeProtocol();
            table('sys_metadata').push({ ...held, name: 'acme_lead' });
            const err = await refusalOf(() => protocol.importUnmanagedPackage({ manifest: renamableBody(), targetNamespace: 'acme' }));
            expect([resolveThrownHttpError(err).status, resolveThrownHttpError(err).code]).toEqual([409, 'RESOURCE_CONFLICT']);
            expect(err.details.collisions).toEqual([
                { type: 'object', name: 'acme_lead', heldBy: "an environment item of package 'com.example.studio'" },
            ]);
            expect(packages.size).toBe(0);
        }
        {
            // CONTROL: the source's own name, held, is no collision of the renamed copy.
            const { protocol, table } = makeProtocol();
            table('sys_metadata').push({ ...held, name: 'crm_lead' });
            const result = await protocol.importUnmanagedPackage({ manifest: renamableBody(), targetNamespace: 'acme' });
            expect(result.copied).toContainEqual({ type: 'object', name: 'acme_lead' });
        }
    });

    it('refuses an existing target base whose namespace differs from `targetNamespace` — 409, nothing written', async () => {
        const { protocol, engine, writes } = makeProtocol();
        engine.registry.installPackage({ id: 'com.example.mine', name: 'Mine', namespace: 'mine' }, 'code');
        const err = await refusalOf(() => protocol.importUnmanagedPackage({
            manifest: renamableBody(), targetPackageId: 'com.example.mine', targetNamespace: 'acme',
        }));
        expect([resolveThrownHttpError(err).status, resolveThrownHttpError(err).code]).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(err.details).toEqual({ targetPackageId: 'com.example.mine' });
        expect(writes).toEqual([]);
    });

    it('refuses a target namespace another package owns — 409, naming `targetNamespace`, nothing written', async () => {
        const { protocol, writes, packages } = makeProtocol({ owners: { acme: ['com.example.acme'] } });
        const err = await refusalOf(() => protocol.importUnmanagedPackage({ manifest: renamableBody(), targetNamespace: 'acme' }));
        expect([resolveThrownHttpError(err).status, resolveThrownHttpError(err).code]).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(err.details).toEqual({ namespace: 'acme', owners: ['com.example.acme'] });
        expect(err.message).toContain('named by `targetNamespace`');
        expect(packages.size).toBe(0);
        expect(writes).toEqual([]);
    });

    it('admits the copy beside the package that owns the SOURCE namespace — a managed install of it included', async () => {
        const { protocol } = makeProtocol({ owners: { crm: ['com.example.crm'] } });
        const result = await protocol.importUnmanagedPackage({ manifest: renamableBody(), targetNamespace: 'acme' });
        expect(result).toMatchObject({ namespace: 'acme', sourceNamespace: 'crm' });
    });

    it('refuses a reference collision the converted body meets — INVALID_REQUEST / 400, before any write', async () => {
        const { protocol, writes, packages } = makeProtocol();
        // The source set already grants on `acme_lead` (an object outside the package), and `crm_lead` moves onto it.
        const err = await refusalOf(() => protocol.importUnmanagedPackage({
            manifest: renamableBody({
                permissions: [{ name: 'crm_ops', label: 'Ops', objects: { crm_lead: { allowRead: true }, acme_lead: { allowRead: true } } }],
            }),
            targetNamespace: 'acme',
        }));
        const envelope = resolveThrownHttpError(err);
        expect([envelope.status, envelope.code]).toEqual([400, 'INVALID_REQUEST']);
        expect(err.details.refused.map((r: any) => `${r.type}/${r.name}`)).toEqual(['permission/crm_ops']);
        expect(err.details.refused[0].reason).toContain("its `objects` key 'crm_lead' follows the copied object to 'acme_lead'");
        expect(writes).toEqual([]);
        expect(packages.size).toBe(0);
    });

    it('refuses a `targetNamespace` its published declaration refuses (not a string) — 400, nothing written', async () => {
        const { protocol, writes } = makeProtocol();
        const err = await refusalOf(() => protocol.importUnmanagedPackage({ manifest: renamableBody(), targetNamespace: 7 }));
        expect([resolveThrownHttpError(err).status, resolveThrownHttpError(err).code]).toEqual([400, 'VALIDATION_ERROR']);
        expect(writes).toEqual([]);
    });
});

/**
 * A body that declares no `namespace` has one derived from its id. Renamed into
 * a `targetNamespace`, a package whose object names all share another prefix
 * is refused, never double-prefixed; anything else keeps ADR-0048 §3.5's
 * rename. The refused body is the shape a publish snapshot that dropped
 * `manifest.namespace` hands over: a gallery package whose objects carry their
 * real prefix, `demoasset_`, under an id that derives `asset_lifecycle_b`.
 */
function namespacelessBody(objectNames: string[], extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id: 'ai.objectstack.gallery.asset-lifecycle-b',
        version: '1.0.0',
        type: 'app',
        name: 'Asset lifecycle',
        objects: objectNames.map((name) => ({
            name, label: name, sharingModel: 'private', fields: { title: { type: 'text', label: 'Title' } },
        })),
        views: [{
            name: `${objectNames[0]}_all`,
            label: 'All',
            object: objectNames[0],
            viewKind: 'list',
            columns: [{ field: 'title', label: 'Title' }],
        }],
        ...extra,
    };
}

const renamedObjects = (body: Record<string, unknown>) =>
    plan(body, { targetNamespace: 'trialdemoasset' }).items
        .filter((i) => i.type === 'object')
        .map((i) => `${i.sourceName} -> ${i.name}`);

describe('a namespace derived from the id, contradicted by the object names\' common prefix — refused, never double-prefixed', () => {
    const refusedPlan = (body: Record<string, unknown>) =>
        (() => { try { plan(body, { targetNamespace: 'trialdemoasset' }); } catch (e) { return e as any; } throw new Error('expected a refusal'); })();

    it('every object sharing a prefix other than the derived namespace is refused — INVALID_REQUEST / 400, naming both', () => {
        const body = namespacelessBody(['demoasset_asset', 'demoasset_site']);
        expect(plan(body).sourceNamespace).toBe('asset_lifecycle_b');
        const err = refusedPlan(body);
        const envelope = resolveThrownHttpError(err);
        expect([envelope.status, envelope.code]).toEqual([400, 'INVALID_REQUEST']);
        expect(err.details.targetNamespace).toBe('trialdemoasset');
        expect(err.details.refused.map((r: any) => `${r.type}/${r.name}`)).toEqual(['object/demoasset_asset', 'object/demoasset_site']);
        const [{ reason }] = err.details.refused;
        // Both prefixes named, and the key whose absence made the guess.
        expect(reason).toContain("derived from its id as 'asset_lifecycle_b'");
        expect(reason).toContain("begins 'demoasset_'");
        expect(reason).toContain('declares no `namespace`');
        expect(err.message).toContain("cannot be installed unmanaged into namespace 'trialdemoasset'");
    });

    it('the verb refuses before anything is written: no base, no row — the snapshot that dropped its namespace', async () => {
        const { protocol, writes, packages, table } = makeProtocol();
        const err = await refusalOf(() => protocol.importUnmanagedPackage({
            manifest: namespacelessBody(['demoasset_asset', 'demoasset_site']), targetNamespace: 'trialdemoasset',
        }));
        expect([resolveThrownHttpError(err).status, resolveThrownHttpError(err).code]).toEqual([400, 'INVALID_REQUEST']);
        expect(err.details.refused.map((r: any) => r.name)).toEqual(['demoasset_asset', 'demoasset_site']);
        expect(writes).toEqual([]);
        expect(packages.size).toBe(0);
        expect(table('sys_metadata')).toEqual([]);
    });

    it('CONTROL: a multi-segment unprefixed name takes the target prefix in front, as ADR-0048 §3.5 renames it', () => {
        expect(renamedObjects(namespacelessBody(['purchase_order']))).toEqual(['purchase_order -> trialdemoasset_purchase_order']);
        // Two names with no common first segment: no shared prefix to contradict the derived one.
        expect(renamedObjects(namespacelessBody(['purchase_order', 'asset_owner']))).toEqual([
            'purchase_order -> trialdemoasset_purchase_order',
            'asset_owner -> trialdemoasset_asset_owner',
        ]);
        // A bare one-segment name too.
        expect(renamedObjects(namespacelessBody(['asset', 'site']))).toEqual([
            'asset -> trialdemoasset_asset',
            'site -> trialdemoasset_site',
        ]);
    });

    it('DECIDED: a single-object package keeps the ADR rename, foreign prefix or not — one name carries no signal', () => {
        // Decided to stay as ADR-0048 §3.5's rename, recorded on the ADR: a single
        // name cannot tell a two-word short name from a foreign prefix.
        expect(renamedObjects(namespacelessBody(['demoasset_asset']))).toEqual(['demoasset_asset -> trialdemoasset_demoasset_asset']);
    });

    it('one stray object beside a shared prefix does not lift the refusal — the group is refused, the stray named nowhere', () => {
        for (const stray of ['site', 'purchase_order']) {
            const err = refusedPlan(namespacelessBody(['demoasset_asset', 'demoasset_site', stray]));
            expect([resolveThrownHttpError(err).status, resolveThrownHttpError(err).code]).toEqual([400, 'INVALID_REQUEST']);
            expect(err.details.targetNamespace).toBe('trialdemoasset');
            expect(err.details.refused.map((r: any) => `${r.type}/${r.name}`)).toEqual(['object/demoasset_asset', 'object/demoasset_site']);
            const [{ reason }] = err.details.refused;
            expect(reason).toContain("derived from its id as 'asset_lifecycle_b'");
            expect(reason).toContain("begin 'demoasset_'");
        }
    });

    it('two refused groups in one body: every object of both is named, in manifest order', () => {
        const err = refusedPlan(namespacelessBody(['beta_x', 'alpha_x', 'beta_y', 'alpha_y']));
        expect([resolveThrownHttpError(err).status, resolveThrownHttpError(err).code]).toEqual([400, 'INVALID_REQUEST']);
        expect(err.details.refused.map((r: any) => `${r.type}/${r.name}`))
            .toEqual(['object/beta_x', 'object/alpha_x', 'object/beta_y', 'object/alpha_y']);
    });

    it('the verb refuses the stray-object package before anything is written: no base, no row', async () => {
        const { protocol, writes, packages, table } = makeProtocol();
        const err = await refusalOf(() => protocol.importUnmanagedPackage({
            manifest: namespacelessBody(['demoasset_asset', 'demoasset_site', 'site']), targetNamespace: 'trialdemoasset',
        }));
        expect([resolveThrownHttpError(err).status, resolveThrownHttpError(err).code]).toEqual([400, 'INVALID_REQUEST']);
        expect(err.details.refused.map((r: any) => r.name)).toEqual(['demoasset_asset', 'demoasset_site']);
        expect(writes).toEqual([]);
        expect(packages.size).toBe(0);
        expect(table('sys_metadata')).toEqual([]);
    });

    it('a two-word short name the package repeats is refused with a stray as without one — the same family, `namespace` lifts it', () => {
        expect(refusedPlan(namespacelessBody(['purchase_order', 'purchase_item'])).details.refused.map((r: any) => r.name))
            .toEqual(['purchase_order', 'purchase_item']);
        expect(refusedPlan(namespacelessBody(['purchase_order', 'purchase_item', 'vendor'])).details.refused.map((r: any) => r.name))
            .toEqual(['purchase_order', 'purchase_item']);
        // Declared, the prefix is the package's own: the names copy under the target in its place.
        expect(renamedObjects(namespacelessBody(['purchase_order', 'purchase_item'], { namespace: 'purchase' }))).toEqual([
            'purchase_order -> trialdemoasset_order',
            'purchase_item -> trialdemoasset_item',
        ]);
    });

    it('CONTROL: one object carrying the derived prefix confirms the derived namespace — nothing is refused', () => {
        expect(renamedObjects(namespacelessBody(['asset_lifecycle_b_asset', 'demoasset_site']))).toEqual([
            'asset_lifecycle_b_asset -> trialdemoasset_asset',
            'demoasset_site -> trialdemoasset_demoasset_site',
        ]);
    });

    it('CONTROL: a declared `namespace` the object names carry renames as before — in place of the declared prefix', () => {
        expect(renamedObjects(namespacelessBody(['demoasset_asset', 'demoasset_site'], { namespace: 'demoasset' }))).toEqual([
            'demoasset_asset -> trialdemoasset_asset',
            'demoasset_site -> trialdemoasset_site',
        ]);
    });

    it('CONTROL: without a rename the plan does not ask — the save door\'s prefix rule answers those names', () => {
        expect(plan(namespacelessBody(['demoasset_asset', 'demoasset_site'])).items.map((i) => i.name))
            .toEqual(['demoasset_asset', 'demoasset_site', 'demoasset_asset_all']);
    });

    it('CONTROL: the verb copies a namespace-less body whose names carry the derived prefix', async () => {
        const { protocol, table } = makeProtocol();
        const result = await protocol.importUnmanagedPackage({
            manifest: namespacelessBody(['asset_lifecycle_b_asset', 'asset_lifecycle_b_site']), targetNamespace: 'trialdemoasset',
        });
        expect(result).toMatchObject({ namespace: 'trialdemoasset', sourceNamespace: 'asset_lifecycle_b' });
        expect(table('sys_metadata').filter((r) => r.state === 'active').map((r) => `${r.type}/${r.name}`).sort()).toEqual([
            'object/trialdemoasset_asset',
            'object/trialdemoasset_site',
            'view/trialdemoasset_asset_all',
        ]);
    });
});

describe('a declared namespace the object names contradict — refused on the rename path, never double-prefixed', () => {
    const refusedPlan = (body: Record<string, unknown>) =>
        (() => { try { plan(body, { targetNamespace: 'trialdemoasset' }); } catch (e) { return e as any; } throw new Error('expected a refusal'); })();

    it('every object the declared prefix rule refuses is refused — INVALID_REQUEST / 400, naming each and the declared namespace', () => {
        const err = refusedPlan(namespacelessBody(['demoasset_asset', 'demoasset_site'], { namespace: 'other' }));
        expect([resolveThrownHttpError(err).status, resolveThrownHttpError(err).code]).toEqual([400, 'INVALID_REQUEST']);
        expect(err.details.targetNamespace).toBe('trialdemoasset');
        expect(err.details.refused.map((r: any) => `${r.type}/${r.name}`)).toEqual(['object/demoasset_asset', 'object/demoasset_site']);
        expect(err.details.refused[0].reason).toContain("declares `namespace` 'other'");
    });

    it('only the objects that miss the declared prefix are named — one carrying it confirms nothing for the rest', () => {
        const err = refusedPlan(namespacelessBody(['other_asset', 'demoasset_site'], { namespace: 'other' }));
        expect([resolveThrownHttpError(err).status, resolveThrownHttpError(err).code]).toEqual([400, 'INVALID_REQUEST']);
        expect(err.details.refused.map((r: any) => r.name)).toEqual(['demoasset_site']);
        // A bare name too: the rename has no declared prefix in it to replace.
        expect(refusedPlan(namespacelessBody(['other_asset', 'site'], { namespace: 'other' })).details.refused.map((r: any) => r.name))
            .toEqual(['site']);
    });

    it('the verb refuses before anything is written: no base, no row', async () => {
        const { protocol, writes, packages, table } = makeProtocol();
        const err = await refusalOf(() => protocol.importUnmanagedPackage({
            manifest: namespacelessBody(['demoasset_asset', 'demoasset_site'], { namespace: 'other' }), targetNamespace: 'trialdemoasset',
        }));
        expect([resolveThrownHttpError(err).status, resolveThrownHttpError(err).code]).toEqual([400, 'INVALID_REQUEST']);
        expect(err.details.refused.map((r: any) => r.name)).toEqual(['demoasset_asset', 'demoasset_site']);
        expect(writes).toEqual([]);
        expect(packages.size).toBe(0);
        expect(table('sys_metadata')).toEqual([]);
    });

    it('CONTROL: without a rename the save door\'s prefix rule refuses the same body — the two doors agree', async () => {
        const { protocol } = makeProtocol();
        const err = await refusalOf(() => protocol.importUnmanagedPackage({
            manifest: namespacelessBody(['demoasset_asset', 'demoasset_site'], { namespace: 'other' }),
        }));
        expect([resolveThrownHttpError(err).status, resolveThrownHttpError(err).code]).toEqual([422, 'NAMESPACE_PREFIX']);
    });
});

describe('the rename parity — one package, one `targetNamespace`, two doors, identical items (#30794)', () => {
    /** Every active row of one package: `type/name` → its stored body. */
    const itemsOf = (table: (name: string) => Row[], packageId: string) => Object.fromEntries(
        table('sys_metadata')
            .filter((r) => r.package_id === packageId && r.state === 'active')
            .map((r) => [`${r.type}/${r.name}`, typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata])
            .sort(([a], [b]) => String(a).localeCompare(String(b))),
    );

    it('duplicatePackage of the package\'s base and the unmanaged import into the same namespace store the same items', async () => {
        const body = renamableBody({
            actions: [{ name: 'crm_new_lead', label: 'New lead', type: 'form', objectName: 'crm_lead', target: 'crm_lead.entry' }],
        });

        // Door 1: the package as a base (an unmanaged copy keeping its names), then duplicated into `acme`.
        const viaDuplicate = makeProtocol();
        await viaDuplicate.protocol.importUnmanagedPackage({ manifest: body, targetPackageId: 'com.example.crm-base' });
        const duplicated = await viaDuplicate.protocol.duplicatePackage({
            sourcePackageId: 'com.example.crm-base', targetPackageId: 'com.example.acme', targetNamespace: 'acme',
        });
        expect(duplicated.failed).toEqual([]);

        // Door 2: the same package imported straight into `acme`.
        const viaImport = makeProtocol();
        await viaImport.protocol.importUnmanagedPackage({ manifest: body, targetPackageId: 'com.example.acme', targetNamespace: 'acme' });

        const duplicatedItems = itemsOf(viaDuplicate.table, 'com.example.acme');
        const importedItems = itemsOf(viaImport.table, 'com.example.acme');
        expect(Object.keys(importedItems)).toEqual([
            'action/acme_new_lead',
            'object/acme_account',
            'object/acme_lead',
            'translation/acme_zh_cn',
            'view/acme_account',
            'view/acme_lead_open',
        ]);
        expect(importedItems).toEqual(duplicatedItems);
        expect(viaImport.packages.get('com.example.acme')?.manifest.namespace)
            .toBe(viaDuplicate.packages.get('com.example.acme')?.manifest.namespace);
    });
});

describe('the sample data, copied when the door asks — the seed receipt (#30808)', () => {
    /** Two datasets in load order: the lead names its account by the account's natural key. */
    const seededBody = (extra: Record<string, unknown> = {}) => renamableBody({
        data: [
            { object: 'crm_account', externalId: 'title', records: [{ title: 'Acme' }, { title: 'crm_lead' }] },
            { object: 'crm_lead', externalId: 'title', records: [{ title: 'First', account: 'Acme' }] },
        ],
        ...extra,
    });
    const seedRows = (table: (name: string) => Row[]) => table('sys_metadata')
        .filter((r) => r.type === 'seed' && r.state === 'active')
        .map((r) => ({ name: r.name, package_id: r.package_id, body: typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata }));

    it('off by default: no `seed` item is planned or written, and the answer lists none', async () => {
        expect(plan(seededBody()).items.filter((i) => i.type === 'seed')).toEqual([]);
        const { protocol, table } = makeProtocol();
        const result = await protocol.importUnmanagedPackage({ manifest: seededBody() });
        expect(result.copied.filter((c: any) => c.type === 'seed')).toEqual([]);
        expect(seedRows(table)).toEqual([]);
    });

    it('asked for: one `seed` item per dataset, after every other item, named `<object>_seed`, the records verbatim', () => {
        const p = plan(seededBody(), { seedData: true });
        const seeds = p.items.filter((i) => i.type === 'seed');
        expect(seeds.map((i) => i.name)).toEqual(['crm_account_seed', 'crm_lead_seed']);
        expect(p.items.slice(-2)).toEqual(seeds);
        expect(seeds[0]!.body).toEqual({ object: 'crm_account', externalId: 'title', records: [{ title: 'Acme' }, { title: 'crm_lead' }] });
    });

    it('under a `targetNamespace`, only `object` follows the rename map: no record value is rewritten, `externalId` stays', () => {
        const p = plan(seededBody(), { seedData: true, targetNamespace: 'acme' });
        const seeds = p.items.filter((i) => i.type === 'seed');
        expect(seeds.map((i) => [i.name, i.body.object])).toEqual([
            ['acme_account_seed', 'acme_account'],
            ['acme_lead_seed', 'acme_lead'],
        ]);
        // A record value spelled like a source object name is data, never a reference to rename.
        expect(seeds[0]!.body.records).toEqual([{ title: 'Acme' }, { title: 'crm_lead' }]);
        expect(seeds[0]!.body.externalId).toBe('title');
    });

    it('a dataset that carries `files` keeps its bytes in the receipt, verbatim — the managed loader is handed them as written', async () => {
        const files = { 'fixtures/hello.txt': { contentType: 'text/plain', size: 2, sha256: '8f434346648f6b96df89dda901c5176b10a6d83961dd3c1ac88b59b2dc327aa4', data: 'aGk=' } };
        const { protocol, table } = makeProtocol();
        await protocol.importUnmanagedPackage({
            manifest: seededBody({ data: [{ object: 'crm_account', externalId: 'title', records: [{ title: 'Acme' }], files }] }),
            seedData: true,
        });
        expect(seedRows(table).map((r) => [r.name, r.body.files])).toEqual([['crm_account_seed', files]]);
    });

    it('names a second dataset of one object `<object>_seed_2`', () => {
        const p = plan(seededBody({
            data: [
                { object: 'crm_lead', externalId: 'title', locale: 'en', records: [{ title: 'First' }] },
                { object: 'crm_lead', externalId: 'title', locale: 'zh-CN', records: [{ title: '首个' }] },
            ],
        }), { seedData: true });
        expect(p.items.filter((i) => i.type === 'seed').map((i) => i.name)).toEqual(['crm_lead_seed', 'crm_lead_seed_2']);
    });

    it('refuses a dataset that names no object or carries no records — INVALID_REQUEST / 400, before anything is written', async () => {
        const body = seededBody({ data: [{ object: 'crm_lead', records: 'none' }, { records: [] }] });
        const planned = (() => { try { plan(body, { seedData: true }); } catch (e) { return e; } return undefined; })() as any;
        expect([resolveThrownHttpError(planned).status, resolveThrownHttpError(planned).code]).toEqual([400, 'INVALID_REQUEST']);
        expect(planned.message).toContain('`data[0]` (object \'crm_lead\') has no `records` array');
        expect(planned.message).toContain('`data[1]` names no `object`');
        // Off, the same body is not this refusal's: `data` stays the door's.
        expect(() => plan(body)).not.toThrow();
        const { protocol, writes, packages } = makeProtocol();
        const err = await refusalOf(() => protocol.importUnmanagedPackage({ manifest: body, seedData: true }));
        expect(resolveThrownHttpError(err).code).toBe('INVALID_REQUEST');
        expect(writes).toEqual([]);
        expect(packages.size).toBe(0);
    });

    it('refuses the copy whole when `seed` is not runtime-creatable — asked of the registry\'s own flag', () => {
        const err = (() => {
            try {
                plan(seededBody(), { seedData: true, isRuntimeCreatable: (t: string) => t !== 'seed' && registryCreatable(t) });
            } catch (e) { return e; }
            return undefined;
        })() as any;
        expect(err?.details?.findings).toEqual([expect.objectContaining({ key: 'data' })]);
    });

    it('the verb writes each seed item into the NEW base, environment-wide, the renamed object in its body', async () => {
        const { protocol, table } = makeProtocol();
        const result = await protocol.importUnmanagedPackage({
            manifest: seededBody(), targetPackageId: 'com.example.acme', targetNamespace: 'acme', seedData: true,
        });
        expect(ImportUnmanagedPackageResponseSchema.parse(result)).toEqual(result);
        expect(result.copied.slice(-2)).toEqual([{ type: 'seed', name: 'acme_account_seed' }, { type: 'seed', name: 'acme_lead_seed' }]);
        const rows = seedRows(table);
        expect(rows.map((r) => [r.name, r.package_id, r.body.object])).toEqual([
            ['acme_account_seed', 'com.example.acme', 'acme_account'],
            ['acme_lead_seed', 'com.example.acme', 'acme_lead'],
        ]);
        expect(rows[0]!.body.records).toEqual([{ title: 'Acme' }, { title: 'crm_lead' }]);
        expect(table('sys_metadata').filter((r) => r.type === 'seed').every((r) => !('organization_id' in r))).toBe(true);
    });

    it('a seed item the save door refuses rolls the whole copy back — no base, no item', async () => {
        const { protocol, table, packages } = makeProtocol();
        const err = await refusalOf(() => protocol.importUnmanagedPackage({
            manifest: seededBody({ data: [{ object: 'crm_lead', externalId: 7, records: [] }] }), seedData: true,
        }));
        expect(resolveThrownHttpError(err).status).toBeGreaterThanOrEqual(400);
        expect(err.details?.failedItem).toEqual({ type: 'seed', name: 'crm_lead_seed' });
        expect(packages.has('com.example.crm-copy')).toBe(false);
        expect(table('sys_metadata').filter((r) => r.package_id === 'com.example.crm-copy' && r.state === 'active')).toEqual([]);
    });

    it('a re-run is refused 409 before any write: the `-copy` base exists', async () => {
        const { protocol, writes } = makeProtocol();
        await protocol.importUnmanagedPackage({ manifest: seededBody(), seedData: true });
        const before = writes.length;
        const err = await refusalOf(() => protocol.importUnmanagedPackage({ manifest: seededBody(), seedData: true }));
        expect([resolveThrownHttpError(err).status, resolveThrownHttpError(err).code]).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(writes.length).toBe(before);
    });


    it('a copied seed item is an environment seed item like any other: a plain save loads nothing, even with every row gone', async () => {
        const { protocol, table, writes } = makeProtocol();
        await protocol.importUnmanagedPackage({ manifest: seededBody(), seedData: true });
        // The state after a purge: the install's one organization, and no row of the dataset.
        table('sys_organization').push({ id: 'org_1', name: 'Acme Corp' });
        const stored = seedRows(table).find((r) => r.name === 'crm_account_seed')!.body;
        const inserts = () => writes.filter((w) => w.op === 'insert' && w.table === 'crm_account').length;

        // A plain save writes metadata only: a seed is applied when it is PUBLISHED. Every
        // record is missing here, so a save that loaded would insert both.
        await protocol.saveMetaItem({ type: 'seed', name: 'crm_account_seed', item: stored, mode: 'publish', packageId: 'com.example.crm-copy' });
        expect(inserts()).toBe(0);
        expect(table('crm_account')).toEqual([]);
    });

    it('drafted and published while its rows are there, a copied seed item loads no row twice', async () => {
        const { protocol, table, writes } = makeProtocol();
        await protocol.importUnmanagedPackage({ manifest: seededBody(), seedData: true });
        // The install's one organization, and the rows the install door loaded
        // from the receipt (`seedSampleData`) under it.
        table('sys_organization').push({ id: 'org_1', name: 'Acme Corp' });
        table('crm_account').push(
            { id: 'a1', title: 'Acme', organization_id: 'org_1' },
            { id: 'a2', title: 'crm_lead', organization_id: 'org_1' },
        );
        const stored = seedRows(table).find((r) => r.name === 'crm_account_seed')!.body;
        const inserts = () => writes.filter((w) => w.op === 'insert' && w.table === 'crm_account').length;

        // Applied create-only (`ignore`, the spec default): every record already has its row.
        await protocol.saveMetaItem({ type: 'seed', name: 'crm_account_seed', item: stored, mode: 'draft', packageId: 'com.example.crm-copy' });
        const published = await protocol.publishPackageDrafts({ packageId: 'com.example.crm-copy' });
        expect(published.seedApplied).toMatchObject({
            success: true, inserted: 0, updated: 0,
            landed: [{ object: 'crm_account', inserted: { total: 0 }, matched: { ids: ['a1', 'a2'], total: 2 } }],
        });
        expect(inserts()).toBe(0);
        expect(table('crm_account').map((r) => r.title)).toEqual(['Acme', 'crm_lead']);
    });

    it('drafted and published after a purge, a copied seed item loads its rows again under the publish rule: no installer, no owner stamped', async () => {
        const { protocol, table } = makeProtocol();
        await protocol.importUnmanagedPackage({ manifest: seededBody(), seedData: true });
        table('sys_organization').push({ id: 'org_1', name: 'Acme Corp' });
        const stored = seedRows(table).find((r) => r.name === 'crm_account_seed')!.body;

        await protocol.saveMetaItem({ type: 'seed', name: 'crm_account_seed', item: stored, mode: 'draft', packageId: 'com.example.crm-copy' });
        const published = await protocol.publishPackageDrafts({ packageId: 'com.example.crm-copy' });
        expect(published.seedApplied).toMatchObject({ success: true, inserted: 2 });
        // A publish names no person to the loader, so the rows carry the
        // organization the loader derives and no owner: the installer rule
        // (`owner_id` / `created_by`) is the install door's, not the publish's.
        expect(table('crm_account').map((r) => [r.title, r.organization_id, r.owner_id, r.created_by]))
            .toEqual([['Acme', 'org_1', undefined, undefined], ['crm_lead', 'org_1', undefined, undefined]]);
    });

    it('`seedData` is the door\'s, never the published request\'s: the declaration still refuses an undeclared key', async () => {
        const { protocol } = makeProtocol();
        const err = await refusalOf(() => protocol.importUnmanagedPackage({ manifest: seededBody(), withSampleData: true }));
        expect(resolveThrownHttpError(err).status).toBe(400);
    });
});

describe('[#31530] the base row, as its own write answered it (`baseInstance`, door-only)', () => {
    /** The protocol over the stub engine, with a `package` service whose `publish` answers `answer`. */
    function withPackageService(answer: (manifest: any) => unknown) {
        const harness = makeEngine();
        const published: any[] = [];
        const packageService = {
            publish: vi.fn(async ({ manifest }: { manifest: any }) => { published.push(manifest); return answer(manifest); }),
        };
        const protocol = new ObjectStackProtocolImplementation(harness.engine, () => new Map([['package', packageService]])) as any;
        return { ...harness, protocol, published, packageService };
    }

    it('answers the base row the package service\'s write answered, beside the published answer', async () => {
        const { protocol, published } = withPackageService((manifest) => ({ success: true, version: manifest.version, createdAt: '2026-11-08 14:40:07' }));
        const result = await protocol.importUnmanagedPackage({ manifest: crmBody() });
        expect(published.map((m) => m.id)).toEqual(['com.example.crm-copy']);
        expect(result.baseInstance).toEqual({ version: published[0].version, createdAt: '2026-11-08 14:40:07' });
        // Door-only: outside the published answer, whose declaration still reads every other key.
        const { baseInstance: _door, ...answer } = result;
        expect(ImportUnmanagedPackageResponseSchema.parse(answer)).toEqual(answer);
        expect(ImportUnmanagedPackageResponseSchema.parse(result)).not.toHaveProperty('baseInstance');
    });

    it('answers none when the write named no stamp, or when there is no package service', async () => {
        const silent = withPackageService(() => ({ success: true }));
        expect(await silent.protocol.importUnmanagedPackage({ manifest: crmBody() })).not.toHaveProperty('baseInstance');
        const { protocol } = makeProtocol();
        expect(await protocol.importUnmanagedPackage({ manifest: crmBody() })).not.toHaveProperty('baseInstance');
    });
});

// [#35143] The publish gate judges a `subflow` / `map` call against every flow
// the deployment holds. This verb writes the package's items one at a time,
// so a flow calling a sibling the package declares AFTER it would meet a gate
// that holds no such flow yet; the verb states its plan's flow names, so the
// sibling resolves and the install goes in whole.
describe('importUnmanagedPackage — a flow calling a sibling flow of the same package', () => {
    const flow = (name: string, calls?: string) => ({
        name,
        label: name,
        type: 'autolaunched',
        status: 'active',
        nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            ...(calls !== undefined ? [{ id: 'call', type: 'subflow', label: 'Call', config: { flowName: calls } }] : []),
        ],
        edges: calls !== undefined ? [{ id: 'e1', source: 'start', target: 'call' }] : [],
    });
    /** A protocol whose automation engine holds another flow, so the gate's universe is not empty. */
    const withAutomation = () => {
        const harness = makeEngine();
        const services = new Map<string, unknown>([['automation', { listFlows: async () => ['other_flow'] }]]);
        const protocol = new ObjectStackProtocolImplementation(harness.engine, () => services as Map<string, any>) as any;
        return { ...harness, protocol };
    };

    it('installs a package that declares the calling flow before the flow it calls', async () => {
        const { protocol, table } = withAutomation();
        const result = await protocol.importUnmanagedPackage({
            manifest: crmBody({ flows: [flow('crm_parent', 'crm_child'), flow('crm_child')] }),
        });
        expect(result.copied.filter((c: { type: string }) => c.type === 'flow')).toEqual([
            { type: 'flow', name: 'crm_parent' },
            { type: 'flow', name: 'crm_child' },
        ]);
        const flows = table('sys_metadata').filter((r) => r.type === 'flow' && r.state === 'active').map((r) => r.name);
        expect(flows.sort()).toEqual(['crm_child', 'crm_parent']);
    });

    it('still refuses a call to a flow neither the package nor the deployment holds, and leaves nothing behind', async () => {
        const { protocol, table, packages } = withAutomation();
        const err = await refusalOf(() => protocol.importUnmanagedPackage({
            manifest: crmBody({ flows: [flow('crm_parent', 'crm_nowhere'), flow('crm_child')] }),
        }));
        const envelope = resolveThrownHttpError(err);
        expect(envelope.status).toBe(422);
        expect(JSON.stringify(err.issues ?? err.details ?? err.cause ?? null)).toContain('flow-subflow-unknown');
        expect(table('sys_metadata').filter((r) => r.state === 'active')).toEqual([]);
        expect(packages.has('com.example.crm-copy')).toBe(false);
    });
});

/**
 * [#40347] Two unmanaged copies of ONE package into one environment at the
 * same moment (two tabs on the install, a double submit). The "A NEW base"
 * check is asked first and the base written only after more awaited checks, so
 * both copies once passed it, both wrote the base, and the one whose item then
 * failed rolled back by uninstalling the target id — the base the other copy
 * had just answered success for. The interleavings are driven, not hoped for:
 * a copy is parked at an await the verb really takes.
 */
describe('two concurrent unmanaged copies of one package — the loser never removes the winner\'s base', () => {
    const TARGET = 'com.example.crm-copy';
    /** The view the save door refuses (it names no columns): a copy carrying it fails at its second item. */
    const failingBody = () => crmBody({ views: [{ name: 'crm_lead_bad', label: 'Bad', object: 'crm_lead', viewKind: 'list' }] });
    const settle = (run: Promise<any>) => run.then((value) => ({ value, err: undefined as any }), (err) => ({ value: undefined as any, err }));
    const activeRows = (table: (name: string) => Row[]) =>
        table('sys_metadata').filter((r) => r.package_id === TARGET && r.state === 'active').map((r) => `${r.type}/${r.name}`).sort();

    /**
     * Park the FIRST call of `member` once it has answered: the answer is taken
     * (before the other copy writes anything), its continuation waits for
     * `release` — the window a slow read opens in production.
     */
    function parkFirst(protocol: any, member: 'unmanagedImportCollisions' | 'installPackage', when: 'after' | 'before') {
        const real = protocol[member].bind(protocol);
        let release!: () => void;
        const gate = new Promise<void>((resolve) => { release = resolve; });
        let reached!: () => void;
        const parked = new Promise<void>((resolve) => { reached = resolve; });
        let calls = 0;
        protocol[member] = async (...args: unknown[]) => {
            const first = calls++ === 0;
            if (first && when === 'before') { reached(); await gate; }
            const answer = await real(...args);
            if (first && when === 'after') { reached(); await gate; }
            return answer;
        };
        return { parked, release };
    }

    it('a copy that passed its checks while another copy installed is refused 409 at its base write; the winner keeps its base and rows', async () => {
        const { protocol, table, packages, writes } = makeProtocol();
        const park = parkFirst(protocol, 'unmanagedImportCollisions', 'after');
        // The loser passed "A NEW base" and its collision read, then stalled;
        // let through, its failing item would roll back the target id.
        const loser = settle(protocol.importUnmanagedPackage({ manifest: failingBody() }));
        await park.parked;
        const winner = await protocol.importUnmanagedPackage({ manifest: crmBody() });
        expect(winner.targetPackageId).toBe(TARGET);
        const winnerRow = packages.get(TARGET);
        const writesAfterWinner = writes.length;

        park.release();
        const { err } = await loser;

        expect(packages.get(TARGET)).toBe(winnerRow);
        expect(activeRows(table)).toEqual(['object/crm_lead', 'view/crm_lead_open']);
        const envelope = resolveThrownHttpError(err);
        expect([envelope.status, envelope.code]).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(err.details).toEqual({ targetPackageId: TARGET });
        expect(writes.length).toBe(writesAfterWinner);
    });

    it('two copies started together: one installs, the other is refused 409 with nothing written', async () => {
        const { protocol, table, packages } = makeProtocol();
        const outcomes = await Promise.all([
            settle(protocol.importUnmanagedPackage({ manifest: crmBody() })),
            settle(protocol.importUnmanagedPackage({ manifest: crmBody() })),
        ]);
        const answered = outcomes.filter((o) => o.err === undefined);
        const refused = outcomes.filter((o) => o.err !== undefined);
        expect(answered).toHaveLength(1);
        expect(refused).toHaveLength(1);
        const envelope = resolveThrownHttpError(refused[0]!.err);
        expect([envelope.status, envelope.code]).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(packages.has(TARGET)).toBe(true);
        expect(activeRows(table)).toEqual(['object/crm_lead', 'view/crm_lead_open']);
    });

    it('the id is held while the first copy\'s base write is still in flight — the registry alone does not show it yet', async () => {
        const { protocol, table, packages } = makeProtocol();
        // The first copy's install is entered but has not reached the registry write.
        const park = parkFirst(protocol, 'installPackage', 'before');
        const first = settle(protocol.importUnmanagedPackage({ manifest: crmBody() }));
        await park.parked;
        expect(packages.has(TARGET)).toBe(false);

        const second = await settle(protocol.importUnmanagedPackage({ manifest: crmBody() }));
        const envelope = resolveThrownHttpError(second.err);
        expect([envelope.status, envelope.code]).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(second.err.details).toEqual({ targetPackageId: TARGET });
        expect(second.err.message).toContain('still running');

        park.release();
        const { value, err } = await first;
        expect(err).toBeUndefined();
        expect(value.targetPackageId).toBe(TARGET);
        expect(activeRows(table)).toEqual(['object/crm_lead', 'view/crm_lead_open']);

        // Settled: the claim is given up, and the id is judged by the registry again.
        const third = await settle(protocol.importUnmanagedPackage({ manifest: crmBody() }));
        expect(resolveThrownHttpError(third.err).code).toBe('RESOURCE_CONFLICT');
        expect(third.err.message).toContain('already exists');
    });

    it('a failed copy releases the id: the next copy installs', async () => {
        const { protocol, table, packages } = makeProtocol();
        const failed = await settle(protocol.importUnmanagedPackage({ manifest: failingBody() }));
        expect(resolveThrownHttpError(failed.err).code).toBe('INVALID_METADATA');
        expect(packages.has(TARGET)).toBe(false);
        const next = await protocol.importUnmanagedPackage({ manifest: crmBody() });
        expect(next.targetPackageId).toBe(TARGET);
        expect(activeRows(table)).toEqual(['object/crm_lead', 'view/crm_lead_open']);
    });

    it('a rollback leaves a base another install re-installed under the id meanwhile, and says so', async () => {
        const { protocol, engine, packages } = makeProtocol();
        const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
            const realSave = protocol.saveMetaItem.bind(protocol);
            let saves = 0;
            let otherRow: unknown;
            protocol.saveMetaItem = async (...args: unknown[]) => {
                if (saves++ === 0) {
                    // Another door installs the same id while this copy writes its items.
                    otherRow = engine.registry.installPackage({ id: TARGET, name: 'Other', namespace: 'crm' }, 'authored');
                }
                return realSave(...args);
            };
            const { err } = await settle(protocol.importUnmanagedPackage({ manifest: failingBody() }));

            expect(packages.get(TARGET)).toBe(otherRow);
            // The failed item's own refusal, unchanged; the rollback reports what it left.
            const envelope = resolveThrownHttpError(err);
            expect([envelope.status, envelope.code]).toEqual([422, 'INVALID_METADATA']);
            expect(err.details).toEqual({
                failedItem: { type: 'view', name: 'crm_lead_bad' },
                copiedBeforeFailure: 1,
                rolledBack: false,
            });
            expect(err.message).toContain(`the base '${TARGET}' was left in place`);
            expect(errorLog).toHaveBeenCalledTimes(1);
        } finally {
            errorLog.mockRestore();
        }
    });
});
