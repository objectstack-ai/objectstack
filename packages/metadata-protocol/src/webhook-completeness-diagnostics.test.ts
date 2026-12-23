// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #43588, #43823 — a stored webhook that can never fire reads as invalid, and
 * the save and publish doors refuse a new one.
 *
 * A webhook with no `triggers` parses, so every read served it as
 * `valid: true` while the dispatcher dropped it and said so only in the server
 * log. The served `_diagnostics` now carry the rule's own finding, under its
 * own id, on the reads an author meets: the list, the item, the layered read
 * behind the editor, and the Diagnostics sweep. The write doors run the same
 * rule. A webhook that was already live without a trigger is the exception: it
 * is still edited, with the finding as an advisory.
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
/** The package a duplicate writes into: a save into it finds it registered. */
const COPY = 'app.copy';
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
            getPackage: (id: string) => (id === APP || id === COPY ? manifest : undefined),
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
        /** A refusal inside it puts every table back, as a store that rolls back does. */
        async transaction(run: (ctx: unknown, info: { owned: boolean }) => unknown) {
            const before = [...tables].map(([table, rows]) => [table, rows.map((row) => ({ ...row }))] as const);
            try {
                return await run(undefined, { owned: true });
            } catch (error) {
                tables.clear();
                for (const [table, rows] of before) tables.set(table, rows);
                throw error;
            }
        },
        syncObjectSchema: async () => true,
    };
    const protocol = new ObjectStackProtocolImplementation(engine as never, () => new Map(), 'env_1') as any;
    const stored = (state: string) => rowsOf('sys_metadata').filter((r) => r.state === state).map((r) => JSON.parse(r.metadata));
    return { protocol, stored, rowsOf };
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

describe('#43588 — a draft states what its publish refuses: over a live one that never fires the finding is a warning', () => {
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

describe('#43823 — the live doors refuse a new webhook that can never fire', () => {
    const REFUSED = { code: 'INVALID_METADATA', status: 422, issues: [expect.objectContaining({ rule: WEBHOOK_WITHOUT_TRIGGERS, path: 'webhooks[0].triggers' })] };
    const refusal = (write: Promise<unknown>) => write.then(() => { throw new Error('the write was not refused'); }, (error) => error);
    const save = (protocol: any, item: Rec, mode?: string) => protocol.saveMetaItem({ ...at(item.name), item, ...(mode ? { mode } : {}) });

    it('a new one is refused, with `triggers` absent or empty, and nothing is stored', async () => {
        for (const item of [NEVER_FIRES, { ...NEVER_FIRES, triggers: [] }, { ...NEVER_FIRES, isActive: true }]) {
            const { protocol, stored } = protocolOver();
            const error = await refusal(save(protocol, item));
            expect(error).toMatchObject(REFUSED);
            expect(JSON.stringify(error.issues) + error.message).not.toContain(SECRET);
            expect(stored('active')).toEqual([]);
        }
    });

    it('CONTROL: one with a trigger, and one that is switched off, save with no finding', async () => {
        const { protocol, stored } = protocolOver();
        for (const item of [FIRES, SWITCHED_OFF]) expect((await save(protocol, item)).advisories ?? [], item.name).toEqual([]);
        expect(stored('active').map((b: Rec) => b.name).sort()).toEqual(['fires', 'switched_off']);
    });

    it('switching one on without a trigger is refused', async () => {
        const { protocol, stored } = protocolOver(SWITCHED_OFF);
        expect(await refusal(save(protocol, { ...SWITCHED_OFF, isActive: true }))).toMatchObject(REFUSED);
        expect(stored('active')).toEqual([SWITCHED_OFF]);
    });

    it('removing the last trigger of a live one is refused', async () => {
        const { protocol, stored } = protocolOver(FIRES);
        expect(await refusal(save(protocol, { ...FIRES, triggers: [] }))).toMatchObject(REFUSED);
        expect(stored('active')).toEqual([FIRES]);
    });

    it('a draft of a new one saves, reads as invalid once, and its publish is refused', async () => {
        const { protocol, stored } = protocolOver();
        await save(protocol, NEVER_FIRES, 'draft');
        const draft = await protocol.getMetaItem({ ...at('never_fires'), state: 'draft' });
        expect(draft.item._diagnostics).toEqual(NEVER);
        // The verdict the AI draft tool answers its save with.
        const judged = await protocol.draftPublishJudgement({ type: 'webhook', name: 'never_fires', packageId: APP });
        expect(judged.refusals).toEqual(REFUSED.issues);
        expect(await refusal(protocol.publishMetaItem(at('never_fires')))).toMatchObject(REFUSED);
        expect(stored('active')).toEqual([]);
        expect(stored('draft').map((b: Rec) => b.name)).toEqual(['never_fires']);
    });

    it('a package publish that carries one publishes nothing and names it', async () => {
        const { protocol, stored } = protocolOver();
        for (const item of [NEVER_FIRES, FIRES]) await save(protocol, item, 'draft');
        const res = await protocol.publishPackageDrafts({ packageId: APP });
        expect(res.success).toBe(false);
        expect(res.failed.filter((f: Rec) => f.code === 'INVALID_METADATA').map((f: Rec) => f.name)).toEqual(['never_fires']);
        expect(stored('active')).toEqual([]);
    });
});

describe('#43823 — the doors that write a webhook at another address refuse one that never fires', () => {
    const addresses = (rows: Rec[]) => rows.map((row) => `${row.name}@${row.package_id}`);

    it('a package duplicate copies it switched off, and switching the copy on is refused', async () => {
        const { protocol, stored, rowsOf } = protocolOver(NEVER_FIRES, FIRES);
        const res = await protocol.duplicatePackage({ sourcePackageId: APP, targetPackageId: COPY, targetNamespace: 'copy' });
        expect(res).toMatchObject({ success: true, failed: [], copied: [{ type: 'webhook', name: 'never_fires' }, { type: 'webhook', name: 'fires' }] });
        expect(res.notes).toEqual([
            expect.objectContaining({ type: 'webhook', name: 'never_fires', code: 'webhook_switched_off' }),
            expect.objectContaining({ type: 'webhook', name: 'fires', code: 'webhook_switched_off' }),
        ]);
        expect(addresses(rowsOf('sys_metadata'))).toEqual([`never_fires@${APP}`, `fires@${APP}`, `never_fires@${COPY}`, `fires@${COPY}`]);
        const copy = () => JSON.parse(rowsOf('sys_metadata').find((row) => row.name === 'never_fires' && row.package_id === COPY)!.metadata as string);
        expect(copy()).toMatchObject({ isActive: false });

        const before = stored('active');
        await expect(protocol.saveMetaItem({ type: 'webhook', name: 'never_fires', packageId: COPY, item: { ...copy(), isActive: true } }))
            .rejects.toMatchObject({ code: 'INVALID_METADATA', message: expect.stringContaining(WEBHOOK_WITHOUT_TRIGGERS) });
        expect(stored('active')).toEqual(before);
    });

    it('a move into a package moves nothing and names it in `refused[]`', async () => {
        const { protocol, rowsOf } = protocolOver();
        for (const body of [NEVER_FIRES, FIRES]) {
            rowsOf('sys_metadata').push({ id: body.name, type: 'webhook', name: body.name, state: 'active', package_id: null, metadata: JSON.stringify(body) });
        }
        const items = [NEVER_FIRES, FIRES].map(({ name }) => ({ type: 'webhook', name }));
        const res = await protocol.moveIntoPackage({ targetPackageId: APP, items });
        expect(res.outcome).toBe('refused');
        expect(res.refused).toEqual([expect.objectContaining({ name: 'never_fires', code: 'INVALID_METADATA' })]);
        expect(addresses(rowsOf('sys_metadata')).sort()).toEqual(['fires@null', 'never_fires@null']);
    });
});

describe('#43823 — one that was already live without a trigger is still edited', () => {
    const ADVISED = [expect.objectContaining({ rule: WEBHOOK_WITHOUT_TRIGGERS, severity: 'warning' })];

    it('a save of another key lands, with the finding as an advisory', async () => {
        const { protocol, stored } = protocolOver(NEVER_FIRES);
        const res = await protocol.saveMetaItem({ ...at('never_fires'), item: { ...NEVER_FIRES, label: 'Renamed' } });
        expect(res.advisories).toEqual(ADVISED);
        expect(stored('active')).toEqual([expect.objectContaining({ name: 'never_fires', label: 'Renamed' })]);
    });

    it('a draft over it publishes, with the finding as an advisory', async () => {
        const { protocol, stored } = protocolOver(NEVER_FIRES);
        await protocol.saveMetaItem({ ...at('never_fires'), item: { ...NEVER_FIRES, label: 'Edited' }, mode: 'draft' });
        const res = await protocol.publishMetaItem(at('never_fires'));
        expect(res.advisories).toEqual(ADVISED);
        expect(stored('active')).toEqual([expect.objectContaining({ label: 'Edited' })]);
    });

    it.each([
        ['the draft saved under the package', at('never_fires')],
        ['the draft saved naming none', { type: 'webhook', name: 'never_fires' }],
    ])('a publish that names no package finds the live one too: %s', async (_how, address) => {
        const { protocol, stored } = protocolOver(NEVER_FIRES);
        await protocol.saveMetaItem({ ...address, item: { ...NEVER_FIRES, label: 'Edited' }, mode: 'draft' });
        const draft = await protocol.getMetaItem({ ...at('never_fires'), state: 'draft' });
        expect(draft.item._diagnostics).toEqual({ valid: true, warnings: [finding] });
        const res = await protocol.publishMetaItem({ type: 'webhook', name: 'never_fires' });
        expect(res.advisories).toEqual(ADVISED);
        expect(stored('active')).toEqual([expect.objectContaining({ label: 'Edited' })]);
    });

    it('a draft stored with no package, beside a live one in a package: the draft and its publish agree', async () => {
        const { protocol, stored, rowsOf } = protocolOver(NEVER_FIRES);
        rowsOf('sys_metadata').push({
            id: 'unbound', type: 'webhook', name: 'never_fires', state: 'draft', package_id: null, metadata: JSON.stringify({ ...NEVER_FIRES, label: 'Edited' }),
        });
        const draft = await protocol.getMetaItem({ ...at('never_fires'), state: 'draft' });
        expect(draft.item._diagnostics).toEqual({ valid: true, warnings: [finding] });
        expect((await protocol.publishMetaItem({ type: 'webhook', name: 'never_fires' })).advisories).toEqual(ADVISED);
        expect(stored('active')).toEqual([expect.objectContaining({ label: 'Edited' })]);
    });

    it('CONTROL: a publish that names no package refuses where the live one has a trigger or is off', async () => {
        for (const live of [{ ...NEVER_FIRES, triggers: ['create'] }, { ...NEVER_FIRES, isActive: false }]) {
            const { protocol, stored } = protocolOver(live);
            await protocol.saveMetaItem({ ...at('never_fires'), item: NEVER_FIRES, mode: 'draft' });
            await expect(protocol.publishMetaItem({ type: 'webhook', name: 'never_fires' })).rejects.toMatchObject({ code: 'INVALID_METADATA' });
            expect(stored('active')).toEqual([live]);
        }
    });

    it('a package publish of a draft over it agrees with the draft: a warning, then published', async () => {
        const { protocol, stored } = protocolOver(NEVER_FIRES);
        await protocol.saveMetaItem({ type: 'webhook', name: 'never_fires', item: { ...NEVER_FIRES, label: 'Edited' }, mode: 'draft' });
        const judged = await protocol.draftPublishJudgement({ type: 'webhook', name: 'never_fires', packageId: APP });
        expect(judged).toMatchObject({ refusals: [], advisories: ADVISED });
        const res = await protocol.publishPackageDrafts({ packageId: APP });
        expect(res.failed ?? []).toEqual([]);
        expect(res.published).toEqual([expect.objectContaining({ name: 'never_fires', advisories: ADVISED })]);
        expect(stored('active')).toEqual([expect.objectContaining({ label: 'Edited' })]);
    });

    it.each([['naming its package', at('never_fires')], ['naming none', { type: 'webhook', name: 'never_fires' }]])(
        'a rollback %s: to a version without triggers over one without, and not over one that was repaired or switched off', async (_how, address) => {
            const { protocol, stored } = protocolOver(NEVER_FIRES);
            const save = (over: Rec) => protocol.saveMetaItem({ ...at('never_fires'), item: { ...NEVER_FIRES, ...over } });
            await save({ label: 'First' });
            await save({ label: 'Second' });
            await protocol.rollbackMetaItem({ ...address, toVersion: 1 });
            expect(stored('active')).toEqual([expect.objectContaining({ label: 'First' })]);
            for (const over of [{ triggers: ['create'] }, { isActive: false }]) {
                await save({ ...over, label: 'Third' });
                await expect(protocol.rollbackMetaItem({ ...address, toVersion: 1 })).rejects.toMatchObject({ code: 'INVALID_METADATA' });
                expect(stored('active')).toEqual([expect.objectContaining({ label: 'Third' })]);
            }
        },
    );

    it('it is repaired, switched off and deleted; once repaired it cannot lose its trigger again', async () => {
        const { protocol, stored } = protocolOver(NEVER_FIRES);
        const save = (over: Rec) => protocol.saveMetaItem({ ...at('never_fires'), item: { ...NEVER_FIRES, ...over } });
        expect((await save({ object: 'account', triggers: ['create'] })).advisories ?? []).toEqual([]);
        await expect(save({})).rejects.toMatchObject({ code: 'INVALID_METADATA' });
        expect((await save({ isActive: false })).advisories ?? []).toEqual([]);
        await protocol.deleteMetaItem(at('never_fires'));
        expect(stored('active')).toEqual([]);
    });

    it('CONTROL: another live one that never fires excuses nothing', async () => {
        const { protocol } = protocolOver(NEVER_FIRES);
        await expect(protocol.saveMetaItem({ ...at('other'), item: { ...NEVER_FIRES, name: 'other' } }))
            .rejects.toMatchObject({ code: 'INVALID_METADATA' });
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
