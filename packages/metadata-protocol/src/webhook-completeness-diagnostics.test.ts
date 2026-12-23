// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #43588 — a stored webhook that can never fire reads as invalid, and nothing
 * but its reads changes.
 *
 * A webhook with no `triggers` parses, so every read served it as
 * `valid: true` while the dispatcher dropped it and said so only in the server
 * log. The served `_diagnostics` now carry the rule's own finding, under its
 * own id, on the reads an author meets: the list, the item, the layered read
 * behind the editor, and the Diagnostics sweep. The write doors do not consult
 * it: the same webhook is still saved, published and deleted.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { describe, expect, it } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { WEBHOOK_WITHOUT_TRIGGERS } from '@objectstack/spec/kernel';
import { NO_PACKAGE_SCOPED_READS } from './no-package-scoped-reads.testkit.js';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { webhookFindingsAsDraftWarnings, withWebhookCompletenessFindings } from './webhook-completeness-diagnostics.js';

type Rec = Record<string, any>;

const APP = 'app.test';
const SECRET = 'signing-value';
const HEADER = 'header-value';
const NEVER_FIRES: Rec = {
    name: 'never_fires', label: 'Never fires', url: 'https://hooks.test/a', secret: SECRET, headers: { 'X-Key': HEADER },
};
const SWITCHED_OFF: Rec = { name: 'switched_off', label: 'Switched off', url: 'https://hooks.test/c', isActive: false };
const FIRES: Rec = { name: 'fires', label: 'Fires', url: 'https://hooks.test/b', object: 'account', triggers: ['create'] };

const matches = (row: Rec, where: Rec = {}): boolean => Object.entries(where).every(([key, want]) => {
    if (want === undefined) return true;
    if (key === '$or') return (want as Rec[]).some((clause) => matches(row, clause));
    if (key === '$and') return (want as Rec[]).every((clause) => matches(row, clause));
    if (key.startsWith('$')) throw new Error(`this store reads no ${key} combinator`);
    if (Array.isArray(want?.$in)) return want.$in.includes(row[key]);
    return row[key] === want;
});

/** The protocol over in-memory tables, `webhooks` stored as live rows of `APP`. */
function protocolOver(...webhooks: Rec[]) {
    const tables = new Map<string, Rec[]>();
    const rowsOf = (table: string) => tables.get(table) ?? (tables.set(table, []), tables.get(table)!);
    let nextId = 0;
    for (const body of webhooks) {
        rowsOf('sys_metadata').push({
            id: `row_${body.name}`, type: 'webhook', name: body.name, state: 'active', package_id: APP, metadata: JSON.stringify(body),
        });
    }
    const manifest = { manifest: { id: APP, type: 'app', version: '1.0.0', namespace: 'test', dependencies: {} } };
    const engine: Rec = {
        manifests: new Map(),
        registry: {
            ...NO_PACKAGE_SCOPED_READS,
            registerItem: () => {},
            registerObject: () => {},
            unregisterItem: () => {},
            getItem: () => undefined,
            getObject: () => undefined,
            listItems: () => [],
            applyNavContributions: (x: unknown) => x,
            getObjectOwner: () => undefined,
            getPackage: (id: string) => (id === APP ? manifest : undefined),
            getAllPackages: () => [manifest],
            isPackageDisabled: () => false,
            getArtifactItem: () => undefined,
        },
        async find(table: string, query?: Rec) {
            const hits = rowsOf(table).filter((row) => matches(row, query?.where));
            return typeof query?.limit === 'number' ? hits.slice(0, query.limit) : hits;
        },
        async findOne(table: string, query: Rec) {
            assertEngineFindOnePredicate(table, query as never);
            return rowsOf(table).find((row) => matches(row, query.where)) ?? null;
        },
        async insert(table: string, data: Rec) {
            nextId += 1;
            rowsOf(table).push({ ...data, id: `new_${nextId}` });
            return { id: `new_${nextId}` };
        },
        async update(table: string, data: Rec, query: Rec) {
            assertEngineUpdateDispatch(data, query as never);
            const row = rowsOf(table).find((r) => matches(r, query.where));
            return row ? { id: Object.assign(row, data).id } : { id: null };
        },
        async delete(table: string, query: Rec) {
            assertEngineDeleteDispatch(query as never);
            const at = rowsOf(table).findIndex((r) => matches(r, query.where));
            if (at < 0) return { deleted: 0 };
            rowsOf(table).splice(at, 1);
            return { deleted: 1 };
        },
        transaction: async (run: (ctx: unknown, info: { owned: boolean }) => unknown) => run(undefined, { owned: true }),
        syncObjectSchema: async () => true,
    };
    const protocol = new ObjectStackProtocolImplementation(engine as never, () => new Map(), 'env_1') as any;
    const stored = (state: string) => rowsOf('sys_metadata').filter((r) => r.state === state).map((r) => JSON.parse(r.metadata));
    return { protocol, stored };
}

const at = (name: string) => ({ type: 'webhook', name, packageId: APP });
const finding = expect.objectContaining({ path: 'triggers', code: WEBHOOK_WITHOUT_TRIGGERS });
const NEVER = { valid: false, errors: [finding] };

describe('#43588 — an active webhook with no triggers is served as invalid', () => {
    it('getMetaItem: the finding is on the item; its secret and headers stay withheld', async () => {
        const { protocol } = protocolOver(NEVER_FIRES, SWITCHED_OFF, FIRES);
        const dead = await protocol.getMetaItem(at('never_fires'));
        expect(dead.item._diagnostics).toEqual(NEVER);
        expect(dead.item.url).toBe(NEVER_FIRES.url);
        expect(JSON.stringify(dead)).not.toContain(SECRET);
        expect(JSON.stringify(dead)).not.toContain(HEADER);
        expect((await protocol.getMetaItem(at('fires'))).item._diagnostics.valid).toBe(true);
        expect((await protocol.getMetaItem(at('switched_off'))).item._diagnostics.valid).toBe(true);
    });

    it('getMetaItems: under the singular and the plural type name', async () => {
        for (const type of ['webhook', 'webhooks']) {
            const res = await protocolOver(NEVER_FIRES, SWITCHED_OFF, FIRES).protocol.getMetaItems({ type });
            const validity = Object.fromEntries(res.items.map((i: Rec) => [i.name, i._diagnostics.valid]));
            expect(validity, type).toEqual({ never_fires: false, switched_off: true, fires: true });
        }
    });

    it('getMetaItemLayered: the read behind the editor', async () => {
        const { protocol } = protocolOver(NEVER_FIRES, SWITCHED_OFF, FIRES);
        const dead = await protocol.getMetaItemLayered(at('never_fires'));
        expect(dead._diagnostics).toEqual(NEVER);
        expect(JSON.stringify(dead)).not.toContain(SECRET);
        expect((await protocol.getMetaItemLayered(at('fires')))._diagnostics.valid).toBe(true);
        expect((await protocol.getMetaItemLayered(at('switched_off')))._diagnostics.valid).toBe(true);
    });

    it('getMetaDiagnostics: the sweep lists it, and only it', async () => {
        const res = await protocolOver(NEVER_FIRES, SWITCHED_OFF, FIRES).protocol.getMetaDiagnostics({ type: 'webhook' });
        expect(res.entries.map((e: Rec) => e.name)).toEqual(['never_fires']);
        expect(JSON.stringify(res)).not.toContain(SECRET);
    });
});

describe('#43588 — a draft states what its publish refuses, so there the finding is a warning', () => {
    const WARNED = { valid: true, warnings: [finding] };
    /** A published webhook and a pending draft of it, both without triggers. */
    async function publishedWithDraft() {
        const over = protocolOver(NEVER_FIRES, FIRES);
        await over.protocol.saveMetaItem({ ...at('never_fires'), item: { ...NEVER_FIRES, label: 'Edited' }, mode: 'draft' });
        return over;
    }

    it('getMetaItem: the draft is valid with the warning, and publishes; the published item stays invalid', async () => {
        const { protocol, stored } = await publishedWithDraft();
        for (const how of [{ state: 'draft' }, { previewDrafts: true }]) {
            const draft = await protocol.getMetaItem({ ...at('never_fires'), ...how });
            expect(draft.item.label, JSON.stringify(how)).toBe('Edited');
            expect(draft.item._diagnostics, JSON.stringify(how)).toEqual(WARNED);
            expect(JSON.stringify(draft)).not.toContain(SECRET);
        }
        expect((await protocol.getMetaItem(at('never_fires'))).item._diagnostics).toEqual(NEVER);

        await protocol.publishMetaItem(at('never_fires'));
        expect(stored('active').find((b: Rec) => b.name === 'never_fires')?.label).toBe('Edited');
        expect((await protocol.getMetaItem(at('never_fires'))).item._diagnostics).toEqual(NEVER);
    });

    it('getMetaItems: the preview list warns on the draft, the published list says invalid', async () => {
        const { protocol } = await publishedWithDraft();
        const verdicts = async (request: Rec) => Object.fromEntries((await protocol.getMetaItems({ type: 'webhook', ...request }))
            .items.map((i: Rec) => [`${i.name}:${i.label}`, i._diagnostics]));
        expect(await verdicts({ previewDrafts: true })).toEqual({ 'never_fires:Edited': WARNED, 'fires:Fires': { valid: true } });
        expect(await verdicts({})).toEqual({ 'never_fires:Never fires': NEVER, 'fires:Fires': { valid: true } });
    });

    it('getMetaItemLayered and getMetaDiagnostics judge the published item, whatever draft is pending', async () => {
        const { protocol } = await publishedWithDraft();
        const layered = await protocol.getMetaItemLayered(at('never_fires'));
        expect(layered.effective.label).toBe('Never fires');
        expect(layered._diagnostics).toEqual(NEVER);
        const sweep = async (p: Rec) => (await p.getMetaDiagnostics({ type: 'webhook' })).entries.map((e: Rec) => e.name);
        expect(await sweep(protocol)).toEqual(['never_fires']);

        const draftOnly = protocolOver();
        await draftOnly.protocol.saveMetaItem({ ...at('never_fires'), item: NEVER_FIRES, mode: 'draft' });
        expect(await sweep(draftOnly.protocol)).toEqual([]);
    });
});

describe('#43588 — the finding is a reading, not a refusal', () => {
    it('a stored one is still edited live, still without triggers', async () => {
        const { protocol, stored } = protocolOver(NEVER_FIRES);
        await protocol.saveMetaItem({ ...at('never_fires'), item: { ...NEVER_FIRES, label: 'Renamed' } });
        expect(stored('active')).toEqual([expect.objectContaining({ name: 'never_fires', label: 'Renamed' })]);
    });

    it('a draft of one is still published', async () => {
        const { protocol, stored } = protocolOver();
        await protocol.saveMetaItem({ ...at('never_fires'), item: NEVER_FIRES, mode: 'draft' });
        await protocol.publishMetaItem(at('never_fires'));
        expect(stored('active').map((b: Rec) => b.name)).toEqual(['never_fires']);
    });

    it('a package publish that carries one publishes it and its neighbour', async () => {
        const { protocol, stored } = protocolOver();
        for (const item of [NEVER_FIRES, FIRES]) await protocol.saveMetaItem({ ...at(item.name), item, mode: 'draft' });
        const res = await protocol.publishPackageDrafts({ packageId: APP });
        expect(res.failed ?? []).toEqual([]);
        expect(stored('active').map((b: Rec) => b.name).sort()).toEqual(['fires', 'never_fires']);
    });

    it('a stored one is still deleted', async () => {
        const { protocol, stored } = protocolOver(NEVER_FIRES);
        await protocol.deleteMetaItem(at('never_fires'));
        expect(stored('active')).toEqual([]);
    });
});

describe('#43588 — withWebhookCompletenessFindings', () => {
    it('keeps the schema errors and warnings it is handed', () => {
        const schemaError = { path: 'url', message: 'Invalid URL', code: 'invalid_format' };
        const warning = { path: 'label', message: 'w' };
        expect(withWebhookCompletenessFindings('webhook', { triggers: [] }, { valid: false, errors: [schemaError], warnings: [warning] }))
            .toEqual({ valid: false, errors: [schemaError, finding], warnings: [warning] });
    });

    it('CONTROL: answers the same object where there is nothing to add', () => {
        const verdict = { valid: true };
        expect(withWebhookCompletenessFindings('webhook', FIRES, verdict)).toBe(verdict);
        expect(withWebhookCompletenessFindings('webhook', SWITCHED_OFF, verdict)).toBe(verdict);
        expect(withWebhookCompletenessFindings('object', { name: 'account' }, verdict)).toBe(verdict);
        expect(withWebhookCompletenessFindings('webhook', NEVER_FIRES, undefined)).toBeUndefined();
    });

    it('webhookFindingsAsDraftWarnings: moves the finding only, and leaves a schema error an error', () => {
        const schemaError = { path: 'url', message: 'Invalid URL', code: 'invalid_format' };
        const served = withWebhookCompletenessFindings('webhook', { triggers: [] }, { valid: false, errors: [schemaError] });
        expect(webhookFindingsAsDraftWarnings(served)).toEqual({ valid: false, errors: [schemaError], warnings: [finding] });
        const refused = { valid: false, errors: [schemaError] };
        expect(webhookFindingsAsDraftWarnings(refused)).toBe(refused);
        expect(webhookFindingsAsDraftWarnings(undefined)).toBeUndefined();
    });
});
