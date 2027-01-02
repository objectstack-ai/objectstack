// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// Pays the lint root's first load at collection, never inside a clocked case.
import './__fixtures__/lint-root-preload.testkit.js';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ObjectStackProtocolImplementation, resetEnvWritableMetadataTypes } from '@objectstack/metadata-protocol';
import { SchemaRegistry } from './registry.js';

/**
 * Tests for the Protocol Implementation's metadata persistence methods.
 * Validates dual-write strategy (SchemaRegistry + database), DB fallback for reads,
 * graceful degradation when DB is unavailable, and the loadMetaFromDb() bootstrap method.
 */
const PKG = 'test_pkg';

/**
 * [#38174] A package-less create is refused (ADR-0070 D1). A case that pins a
 * package-less save keeps it by answering the store reads with the item's
 * package-less row (the row it saves in place over), as a stored row would.
 */
function answerLooseRow(engine: any, type: string, name: string, body: Record<string, unknown>) {
    const row = { id: `loose-${name}`, type, name, package_id: null, organization_id: null, state: 'active', metadata: JSON.stringify(body) };
    // [#44844] One store: the read of one row answers what the read of many holds.
    engine.findOne.mockImplementation(async (table: string, opts: any) => (await engine.find(table, opts))[0] ?? null);
    engine.find.mockImplementation(async (table: string, opts: any) => {
        const where = opts?.where ?? {};
        if (table !== 'sys_metadata' || where.name !== name) return [];
        if (where.state !== undefined && where.state !== 'active') return [];
        if (where.package_id !== undefined && where.package_id !== null) return [];
        return [row];
    });
}

describe('ObjectStackProtocolImplementation - Metadata Persistence', () => {
    let protocol: ObjectStackProtocolImplementation;
    let mockEngine: any;
    let registry: SchemaRegistry;

    const sampleApp = {
        name: 'test_app',
        label: 'Test App',
        description: 'A test application',
    };

    /** [#6190] An overlay-enabled specimen — `view` declares
     *  `allowEnvironmentOverlay`, so an environment may overlay a packaged
     *  one; it was the type that could carry an org-scoped row before
     *  ADR-0131 D6. */
    const sampleView = {
        name: 'test_grid',
        type: 'grid',
        label: 'Test Grid',
        object: 'test_task', // [#7741] the inline arm requires the object binding pair
        viewKind: 'list',
        columns: ['id', 'title'],
    };

    beforeEach(() => {
        // Each test owns a fresh registry instance — the protocol reads it
        // via `engine.registry`, mirroring the real ObjectQL contract.
        registry = new SchemaRegistry({ multiTenant: false });
        // [#38174] A package-less create is refused (ADR-0070 D1): the new items
        // the accepting cases save are saved into this writable, installed package.
        registry.installPackage({ id: PKG, name: PKG, version: '1.0.0' } as any, 'authored');

        mockEngine = {
            registry,
            find: vi.fn().mockResolvedValue([]),
            findOne: vi.fn().mockResolvedValue(null),
            insert: vi.fn().mockResolvedValue({ id: 'new-uuid' }),
            update: vi.fn().mockResolvedValue({ id: 'existing-uuid' }),
            delete: vi.fn().mockResolvedValue({ deleted: 1 }),
            count: vi.fn().mockResolvedValue(0),
            aggregate: vi.fn().mockResolvedValue([]),
        };
        protocol = new ObjectStackProtocolImplementation(mockEngine);
    });

    afterEach(() => {
        vi.clearAllMocks();
    });

    // ═══════════════════════════════════════════════════════════════
    // saveMetaItem — dual-write (registry + database)
    // ═══════════════════════════════════════════════════════════════

    // ═══════════════════════════════════════════════════════════════
    // ADR-0005 (revised 2026-05): per-organization overlay isolation
    // ═══════════════════════════════════════════════════════════════

    describe('[ADR-0131 D6/D7] every read is the environment\'s, whatever organization the caller names', () => {
        // The per-organization overlay axis is retired and the family declares
        // no organization column: no query names one, and a caller naming an
        // organization is served the environment's rows.
        const envOnly = (envBody: unknown) => (_table: string, opts: any) => {
            if (opts?.where && 'organization_id' in opts.where) {
                throw new Error('a sys_metadata read named the retired organization column');
            }
            return Promise.resolve(envBody);
        };

        it('getMetaItem serves the environment row, and never names an organization', async () => {
            // [#24371] The item's active rows are ONE `find`; the head read
            // behind `version` is a `findOne`. Neither names an organization.
            const envRow = { type: 'view', name: 'test_grid', state: 'active', metadata: JSON.stringify({ ...sampleView, label: 'Env Default' }) };
            mockEngine.find.mockImplementation(envOnly([envRow]));
            mockEngine.findOne.mockImplementation(envOnly(envRow));
            const result = await protocol.getMetaItem({
                type: 'view', name: 'test_grid', organizationId: 'org_alpha',
            } as { type: string; name: string });
            expect((result.item as any).label).toBe('Env Default');
            for (const [table, query] of [...mockEngine.find.mock.calls, ...mockEngine.findOne.mock.calls]) {
                if (table === 'sys_metadata') expect((query as any)?.where ?? {}).not.toHaveProperty('organization_id');
            }
        });

        it('getMetaItems lists the environment rows, whatever organization the caller names', async () => {
            mockEngine.find.mockImplementation((table: string, opts: any) => envOnly(
                table === 'sys_metadata' && opts?.where?.state !== 'draft'
                    ? [
                        { type: 'view', name: 'shared', state: 'active', metadata: JSON.stringify({ name: 'shared', label: 'Env Default' }) },
                        { type: 'view', name: 'env_only', state: 'active', metadata: JSON.stringify({ name: 'env_only', label: 'Env Only' }) },
                    ]
                    : [],
            )(table, opts));
            const result = await protocol.getMetaItems({ type: 'view', organizationId: 'org_alpha' } as { type: string });
            const names = (result.items as any[]).map((i) => i.name).sort();
            expect(names).toEqual(['env_only', 'shared']);
            expect((result.items as any[]).find((i) => i.name === 'shared').label).toBe('Env Default');
        });
    });

    describe('getMetaItems draft-overlay preview (ADR-0033)', () => {
        const seedActiveAndDraft = () => mockEngine.find.mockImplementation((_t: string, opts: any) => {
            const w = opts?.where ?? {};
            if (w.type !== 'app') return Promise.resolve([]);
            if (w.state === 'active') {
                return Promise.resolve([
                    { type: 'app', name: 'shared', state: 'active', metadata: JSON.stringify({ name: 'shared', label: 'Active' }) },
                    { type: 'app', name: 'published_only', state: 'active', metadata: JSON.stringify({ name: 'published_only', label: 'Pub' }) },
                ]);
            }
            if (w.state === 'draft') {
                return Promise.resolve([
                    { type: 'app', name: 'shared', state: 'draft', package_id: 'app.x', metadata: JSON.stringify({ name: 'shared', label: 'Draft' }) },
                    { type: 'app', name: 'draft_only', state: 'draft', package_id: 'app.x', metadata: JSON.stringify({ name: 'draft_only', label: 'New' }) },
                ]);
            }
            return Promise.resolve([]);
        });

        it('overlays drafts on active when previewDrafts is set (draft wins, draft-only surfaces, _draft tagged)', async () => {
            seedActiveAndDraft();
            const result = await protocol.getMetaItems({ type: 'app', previewDrafts: true });
            const items = result.items as any[];
            expect(items.map((i) => i.name).sort()).toEqual(['draft_only', 'published_only', 'shared']);
            const shared = items.find((i) => i.name === 'shared');
            expect(shared.label).toBe('Draft');     // draft wins over active
            expect(shared._draft).toBe(true);
            const draftOnly = items.find((i) => i.name === 'draft_only');
            expect(draftOnly._draft).toBe(true);
            expect(draftOnly._packageId).toBe('app.x');
            expect(items.find((i) => i.name === 'published_only')._draft).toBeUndefined(); // active untouched
        });

        it('hides drafts by default (no previewDrafts)', async () => {
            seedActiveAndDraft();
            const result = await protocol.getMetaItems({ type: 'app' });
            const items = result.items as any[];
            expect(items.map((i) => i.name).sort()).toEqual(['published_only', 'shared']);
            expect(items.find((i) => i.name === 'shared').label).toBe('Active');
            expect(items.some((i) => i.name === 'draft_only')).toBe(false);
        });
    });

    describe('getMetaItem draft-overlay preview (ADR-0033)', () => {
        it('returns the draft when previewDrafts and a draft exists (_draft tagged, non-strict)', async () => {
            mockEngine.findOne.mockImplementation((_t: string, opts: any) => {
                const w = opts?.where ?? {};
                if (w.state === 'draft' && w.name === 'lead') {
                    return Promise.resolve({ type: 'object', name: 'lead', state: 'draft', package_id: 'app.x', metadata: JSON.stringify({ name: 'lead', label: 'Draft Lead' }) });
                }
                return Promise.resolve(null);
            });
            const res: any = await protocol.getMetaItem({ type: 'object', name: 'lead', previewDrafts: true });
            expect(res.item.label).toBe('Draft Lead');
            expect(res.item._draft).toBe(true);
        });

        it('falls back to active when previewDrafts but no draft exists (no no_draft 404)', async () => {
            const active = { type: 'object', name: 'lead', state: 'active', metadata: JSON.stringify({ name: 'lead', label: 'Active Lead' }) };
            mockEngine.findOne.mockImplementation((_t: string, opts: any) => {
                const w = opts?.where ?? {};
                if (w.state === 'active' && w.name === 'lead') return Promise.resolve(active);
                return Promise.resolve(null); // no draft row
            });
            // [#24371] The active rows are one `find` (both spellings).
            mockEngine.find.mockImplementation((_t: string, opts: any) => {
                const w = opts?.where ?? {};
                return Promise.resolve(w.state === 'active' && w.name === 'lead' ? [active] : []);
            });
            const res: any = await protocol.getMetaItem({ type: 'object', name: 'lead', previewDrafts: true });
            expect(res.item.label).toBe('Active Lead');
            expect(res.item._draft).toBeUndefined();
        });
    });

    describe('saveMetaItem', () => {
        // [commit fd6bdf89f] WAS `rejects.toThrow('Item data is required')` — a bare
        // message match that stayed green while the refusal declared no
        // ADR-0112 envelope at all, so `clientFacingFailureText` withheld the
        // sentence and the REST boundary served `500 INTERNAL_ERROR`. The
        // envelope is the contract; assert it.
        it('refuses a missing item with the ADR-0112 envelope (400 INVALID_REQUEST)', async () => {
            const err: any = await protocol.saveMetaItem({ type: 'app', name: 'test_app' })
                .then(() => { throw new Error('saveMetaItem ACCEPTED a request with no item'); })
                .catch((e: any) => e);

            expect(err.code).toBe('INVALID_REQUEST');
            expect(err.status).toBe(400);
            expect(err.message).toContain("requires an 'item' body");
        });

        it('writes the saved body through to the SchemaRegistry for non-object types (#4521)', async () => {
            // INVERTED from "should NOT mutate the SchemaRegistry for
            // non-object types (ADR-0005)". That assertion was written when
            // mutating the registry here meant OVERWRITING the artifact in
            // place, so `deleteMetaItem` ("reset to artifact default") would
            // have had nothing left to restore. That is no longer how the
            // registry stores the two: an artifact lives under the composite
            // `<packageId>:<name>` key, an overlay is a plain-key SHADOW, and
            // `restoreArtifactRegistryView` drops the shadow on delete. The
            // read side (`getMetaItems` hydration) has been writing that
            // shadow for a long time.
            //
            // Leaving the write alone therefore did not protect the artifact —
            // it only made a READ the thing that repaired the registry: a
            // just-saved overlay was listed but NOT dispatchable until someone
            // listed the type, because `resolveRouteActionDeclaration` reads
            // the registry (#4432 F1 → #4521). The rest of ADR-0005 is intact:
            // `sys_metadata` is still the authoritative store and `getMetaItem`
            // still consults it first.
            await protocol.saveMetaItem({ packageId: PKG, type: 'app', name: 'test_app', item: sampleApp });

            const stored = registry.getItem('app', 'test_app');
            expect(stored).toBeDefined();
            expect((stored as any).name).toBe('test_app');
        });

        it('should register `object` type items in SchemaRegistry (engine schema-sync needs it)', async () => {
            await protocol.saveMetaItem({ packageId: PKG,
                type: 'object',
                name: 'test_obj',
                // [#8310] The runtime object door requires an authored OWD.
                item: { name: 'test_obj', label: 'Test', sharingModel: 'private', fields: {} },
            });

            const stored = registry.getItem('object', 'test_obj');
            expect(stored).toBeDefined();
            expect((stored as any).name).toBe('test_obj');
        });

        it('should insert a new record in the database when item does not exist', async () => {
            mockEngine.findOne.mockResolvedValue(null); // not existing

            await protocol.saveMetaItem({ packageId: PKG, type: 'app', name: 'test_app', item: sampleApp });

            expect(mockEngine.findOne).toHaveBeenCalledWith('sys_metadata', {
                // ADR-0048 — the save scopes the lookup to its package's row
                // ([#38174] a package-less create is refused, ADR-0070 D1).
                where: { type: 'app', name: 'test_app', state: 'active', package_id: PKG },
                // [#21911] The platform store read carries the explicit system opt-in.
                context: { isSystem: true },
            });
            expect(mockEngine.insert).toHaveBeenCalledWith('sys_metadata', expect.objectContaining({
                name: 'test_app',
                type: 'app',
                state: 'active',
                version: 1,
                metadata: JSON.stringify(sampleApp),
            }), expect.anything());
        });

        it('scopes the upsert lookup to the requested package (ADR-0048 #1824)', async () => {
            // A save bound to package B must look up B's own row, not match (and
            // overwrite) package A's same-name overlay — that is what lets two
            // installed packages keep independent customizations.
            mockEngine.findOne.mockResolvedValue(null);
            // [#26708] Package B is installed: a save naming a package no
            // installed package has is refused before it is written.
            registry.installPackage({ id: 'com.acme.beta', name: 'Beta', version: '1.0.0' } as any, 'authored');
            // …and the object its grid binds is one it ships: an installed
            // package's write is judged against its closure.
            registry.registerObject({ name: 'test_task', label: 'Task', fields: { title: { type: 'text', label: 'Title' } } } as never, 'com.acme.beta');

            // [#6190] `app` -> `view` for the same reason as the org-persistence
            // case above: the package dimension this pins is untouched, but the
            // ORG dimension now requires a type that declares a per-org channel.
            await protocol.saveMetaItem({
                type: 'view', name: 'test_grid', item: sampleView, packageId: 'com.acme.beta',
            });

            expect(mockEngine.findOne).toHaveBeenCalledWith('sys_metadata', {
                where: { type: 'view', name: 'test_grid', state: 'active', package_id: 'com.acme.beta' },
                // [#21911] The platform store read carries the explicit system opt-in.
                context: { isSystem: true },
            });
            expect(mockEngine.insert).toHaveBeenCalledWith('sys_metadata', expect.objectContaining({
                package_id: 'com.acme.beta',
            }), expect.anything());
        });

        it('should update an existing record in the database and increment version', async () => {
            const existingRecord = { id: 'existing-uuid', type: 'app', name: 'test_app', state: 'active', package_id: PKG, version: 2 };
            mockEngine.findOne.mockResolvedValue(existingRecord);

            // parentVersion: null because the mock row has no checksum column
            // (existingHash = existing?.checksum ?? null = null).
            await protocol.saveMetaItem({ packageId: PKG, type: 'app', name: 'test_app', item: sampleApp, parentVersion: null });

            expect(mockEngine.update).toHaveBeenCalledWith('sys_metadata', expect.objectContaining({
                metadata: JSON.stringify(sampleApp),
                version: 1, // history-based counter (empty history → 1)
            }), expect.objectContaining({
                where: { id: 'existing-uuid' }
            }));
            // The history append is the only sys_metadata insert on a successful update.
            expect(mockEngine.insert).toHaveBeenCalledWith('sys_metadata_history', expect.anything(), expect.anything());
            expect(mockEngine.insert).not.toHaveBeenCalledWith('sys_metadata', expect.anything(), expect.anything());
        });

        it('should return success=true on DB success (control-plane path)', async () => {
            answerLooseRow(mockEngine, 'app', 'test_app', { ...sampleApp, label: 'Seeded' });
            const result = await protocol.saveMetaItem({ type: 'app', name: 'test_app', item: sampleApp });

            expect(result.success).toBe(true);
            // #5265 — the registry here is empty, so `test_app` is backed by no
            // code artifact: this write overlays nothing, and the receipt must
            // not claim it did. It still has to carry the same substance the
            // overlay sentence carries — the type, the name, the org dimension
            // and the change-log cursor.
            expect(result.message).not.toMatch(/customization overlay/);
            expect(result.message).toMatch(/^Saved app 'test_app' \(env-wide, state=active\) \[seq=\d+\]$/);
        });

        it('[#5265] an artifact-backed save still reports a customization overlay', async () => {
            // The other half of the same fact: when a code package DOES ship
            // this name, the row genuinely customizes it and the historical
            // sentence is the true one. Pinned so the split cannot collapse
            // into "never say overlay".
            // [ADR-0131 D6] The specimen is a packaged VIEW, the regime-O type
            // whose overlay the registry allows. It was a packaged `app` behind
            // the `OS_METADATA_WRITABLE=app` hatch (commit ee58392e1 rolled
            // `app`'s `allowEnvironmentOverlay` back to `false`), but managed content
            // is sealed now and the hatch no longer opens that overlay.
            const sampleView = { name: 'test_grid', label: 'Test Grid', object: 'account', list: { columns: ['name'] } };
            registry.registerItem('view', { ...sampleView }, 'name', 'com.acme.showcase');

            const result = await protocol.saveMetaItem({
                type: 'view', name: 'test_grid', item: sampleView,
            });

            expect(result.success).toBe(true);
            expect(result.message).toMatch(
                /^Saved customization overlay \(env-wide, state=active\) — type=view, name=test_grid \[seq=\d+\]$/,
            );
        });

        it('should fail-fast when DB findOne is unavailable (ADR-0005)', async () => {
            // ADR-0005 removed the silent in-memory degrade — DB write failures
            // must surface so callers know persistence failed.
            // [#21694] The first read a save makes is the ADR-0010 `_lock`
            // gate's, on this kernel as on an environment-bound one, and it
            // fails CLOSED (#5706): a 503 that carries the driver error on
            // `cause`, before anything is written. [#21761] The gate reads
            // every row of the item in scope (`find`), so the outage is the
            // whole read side, not `findOne` alone.
            const outage = new Error('Connection refused');
            mockEngine.findOne.mockRejectedValue(outage);
            mockEngine.find.mockRejectedValue(outage);

            const err: any = await protocol.saveMetaItem({ type: 'app', name: 'test_app', item: sampleApp })
                .then(() => null, (e: unknown) => e);
            expect(err).toBeInstanceOf(Error);
            expect({ code: err.code, status: err.status }).toEqual({ code: 'SERVICE_UNAVAILABLE', status: 503 });
            expect(err.cause).toBe(outage);
            expect(mockEngine.insert).not.toHaveBeenCalledWith('sys_metadata', expect.anything(), expect.anything());
        });

        it('should fail-fast with 500 when DB insert fails (ADR-0005)', async () => {
            mockEngine.findOne.mockResolvedValue(null);
            mockEngine.insert.mockRejectedValue(new Error('Table not found'));

            await expect(
                protocol.saveMetaItem({ packageId: PKG, type: 'app', name: 'test_app', item: sampleApp })
            ).rejects.toThrow(/Table not found/);
        });

        it('should use version=1 for initial insert when existing record has no version', async () => {
            mockEngine.findOne.mockResolvedValue(null);

            await protocol.saveMetaItem({ packageId: PKG, type: 'app', name: 'test_app', item: sampleApp });

            expect(mockEngine.insert).toHaveBeenCalledWith('sys_metadata', expect.objectContaining({
                version: 1,
            }), expect.anything());
        });

        it('should handle existing record with version=0 and increment to 1', async () => {
            mockEngine.findOne.mockResolvedValue({ id: 'uuid', type: 'app', name: 'test_app', state: 'active', package_id: PKG, version: 0 });

            // parentVersion: null because the mock row has no checksum column.
            await protocol.saveMetaItem({ packageId: PKG, type: 'app', name: 'test_app', item: sampleApp, parentVersion: null });

            expect(mockEngine.update).toHaveBeenCalledWith('sys_metadata', expect.objectContaining({
                version: 1, // history-based counter (empty history → 1)
            }), expect.anything());
        });

        // ─── Spec validation (ADR-0005 §"Validation") ───────────────────
        describe('spec validation', () => {
            const validView = {
                name: 'all_leads',
                label: 'All Leads',
                type: 'grid',
                object: 'lead', // [#7741] the inline arm requires the object binding pair
                viewKind: 'list',
                data: { provider: 'object', object: 'lead' },
                columns: ['first_name', 'last_name'],
            };
            const validDashboard = {
                name: 'sales_dashboard',
                label: 'Sales',
                widgets: [{
                    id: 'pipeline',
                    title: 'Pipeline',
                    type: 'metric',
                    // ADR-0021 single-form: widgets bind a dataset + select values by name.
                    dataset: 'opportunity_metrics',
                    values: ['amount_sum'],
                    layout: { x: 0, y: 0, w: 3, h: 2 },
                }],
            };

            it('accepts a spec-conformant view payload', async () => {
                answerLooseRow(mockEngine, 'view', 'all_leads', { ...validView, label: 'Seeded' });
                await expect(
                    protocol.saveMetaItem({ type: 'view', name: 'all_leads', item: validView })
                ).resolves.toMatchObject({ success: true });
                expect(mockEngine.insert).toHaveBeenCalled();
            });

            it('accepts a container-shape view payload (list + listViews)', async () => {
                // This is the shape `defineView()`, Studio's metadata designer,
                // and artifact-shipped views (e.g. service-ai/ai_traces) all
                // produce. It conforms to `@objectstack/spec` ViewSchema, not
                // ListViewSchema. Regression guard for the bug where the
                // overlay validator picked ListViewSchema for every `view`
                // and rejected the container with `columns: Invalid input`.
                const containerView = {
                    name: 'ai_traces',
                    list: {
                        type: 'grid',
                        data: { provider: 'object', object: 'ai_traces' },
                        columns: [{ field: 'created_at' }],
                    },
                    listViews: {
                        errors: {
                            label: 'Errors',
                            type: 'grid',
                            data: { provider: 'object', object: 'ai_traces' },
                            columns: [{ field: 'error' }],
                        },
                    },
                    _packageId: 'com.objectstack.service-ai',
                };
                answerLooseRow(mockEngine, 'view', 'ai_traces', { ...containerView, _packageId: undefined, listViews: {} });
                await expect(
                    protocol.saveMetaItem({ type: 'view', name: 'ai_traces', item: containerView })
                ).resolves.toMatchObject({ success: true });
            });

            it('[ADR-0159 D7] refuses a container-shape view payload holding a form only, at `form`; the same form saves as a `form` item', async () => {
                const body = {
                    type: 'tabbed',
                    sections: [{ name: 'main', label: 'Main', fields: [{ field: 'first_name' }] }],
                };
                const formContainer = {
                    name: 'lead_form_only',
                    form: { ...body, data: { provider: 'object', object: 'lead' } },
                };
                const err: any = await protocol
                    .saveMetaItem({ type: 'view', name: 'lead_form_only', item: formContainer })
                    .catch((e: unknown) => e);
                expect({ code: err?.code, status: err?.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
                const atForm = err.issues.find((i: any) => i.path === 'form');
                expect(atForm, JSON.stringify(err.issues)).toBeDefined();
                expect(atForm.message).toMatch(/^`view\.form` was removed in @objectstack\/spec 19\.0\.0 \(ADR-0159 D7\)/);

                // Protocol 19: the form is its own item, named `OBJECT.KEY`, on an object its package holds.
                registry.registerObject({ name: 'lead', label: 'Lead', fields: { first_name: { type: 'text', label: 'First name' } } } as any, PKG);
                await expect(
                    protocol.saveMetaItem({ packageId: PKG, type: 'form', name: 'lead.form', item: { name: 'lead.form', object: 'lead', ...body } })
                ).resolves.toMatchObject({ success: true });
            });

            it('accepts a spec-conformant dashboard payload', async () => {
                // [#7529] An ACTIVE dashboard save is now judged by
                // `validateWidgetBindings` at the runtime publish gate, so
                // "spec-conformant" includes referential coherence: the
                // dataset the widget binds must resolve in the live registry
                // (maintainer-ruled 2026-08-12 — a dangling binding is refused
                // at publish, never answered 200; this fixture's old
                // acceptance WITHOUT the dataset was exactly the card's
                // symptom). Register the dataset the same way the engine's
                // metadata loader does, measure named 'amount_sum' so the
                // widget's `values` selection resolves too.
                registry.registerItem('dataset', {
                    name: 'opportunity_metrics',
                    object: 'opportunity',
                    measures: [{ name: 'amount_sum', field: 'amount', aggregate: 'sum' }],
                }, 'name');

                await expect(
                    protocol.saveMetaItem({ packageId: PKG,
                        type: 'dashboard',
                        name: 'sales_dashboard',
                        item: validDashboard,
                    })
                ).resolves.toMatchObject({ success: true });
                expect(mockEngine.insert).toHaveBeenCalled();
            });

            it('[#20051] stores the console\'s declared round-trip keys; [#26711] refuses the `objectName` alias by name', async () => {
                // Re-judged at stage (iv) of #20051: was "preserves Studio-only
                // auxiliary fields verbatim". A saved view now stores the parsed
                // value of every key its body carried. `isPinned` / `isDefault` /
                // `sortOrder` survive because the list overlay DECLARES them
                // (`VIEW_CONSOLE_ROUND_TRIP_KEYS`). `objectName` is the
                // console's alias of `object`, which the member does not
                // declare: stage (iv) dropped it on a success, and since #26711
                // the `view` write door refuses it, pointing at `object`.
                const declared = {
                    ...validView,
                    isPinned: true,
                    isDefault: false,
                    sortOrder: 5,
                };

                answerLooseRow(mockEngine, 'view', 'all_leads', { ...validView, label: 'Seeded' });
                await protocol.saveMetaItem({
                    type: 'view',
                    name: 'all_leads',
                    item: declared,
                });

                const insertCall = mockEngine.insert.mock.calls[0];
                const persisted = JSON.parse(insertCall[1].metadata);
                expect(persisted).toEqual(declared);
                expect(persisted.object).toBe('lead');

                mockEngine.insert.mockClear();
                let caught: any;
                try {
                    await protocol.saveMetaItem({
                        type: 'view',
                        name: 'all_leads',
                        item: { ...declared, objectName: 'lead' },
                    });
                } catch (e) { caught = e; }
                expect(caught?.code).toBe('INVALID_METADATA');
                expect(caught?.status).toBe(422);
                expect(caught.message).toContain('Did you mean `objectName` → `object`?');
                // [#28355] The refusal's own `denied` audit row is the only insert;
                // no `sys_metadata` row is written.
                expect((mockEngine.insert as any).mock.calls.map(([table, row]: any[]) => [table, row.code]))
                    // adr0112-ok: D6b — persisted audit column, its own vocabulary
                    .toEqual([['sys_metadata_audit', 'invalid_metadata']]);
            });

            it('rejects an invalid view (container with a listView missing `columns`) with 422', async () => {
                // The `defineView` container shape (left intact by the view-write
                // normalizer) is strictly validated: a named sub-view missing the
                // required `columns` is rejected.
                const invalid = {
                    list: { type: 'grid', data: { provider: 'object', object: 'lead' }, columns: ['name'] },
                    listViews: {
                        bad: { type: 'grid', data: { provider: 'object', object: 'lead' } }, // columns missing
                    },
                };
                let caught: any;
                try {
                    await protocol.saveMetaItem({
                        type: 'view',
                        name: 'bad_view',
                        item: invalid,
                    });
                } catch (e) { caught = e; }

                expect(caught).toBeDefined();
                expect(caught.code).toBe('INVALID_METADATA');
                expect(caught.status).toBe(422);
                // `code` and `status` above ARE the machine assertion; what the
                // message owes is the human sentence, which is asserted as prose.
                expect(caught.message).toMatch(/failed spec validation/);
                expect(Array.isArray(caught.issues)).toBe(true);
                // [#28355] The refusal's own `denied` audit row is the only insert;
                // no `sys_metadata` row is written.
                expect((mockEngine.insert as any).mock.calls.map(([table, row]: any[]) => [table, row.code]))
                    // adr0112-ok: D6b — persisted audit column, its own vocabulary
                    .toEqual([['sys_metadata_audit', 'invalid_metadata']]);
            });

            it('rejects a dashboard with wrong-typed widgets with 422', async () => {
                const invalid = {
                    name: 'bad_dashboard',
                    label: 'Bad',
                    widgets: 'not-an-array', // must be an array of widgets
                };
                let caught: any;
                try {
                    await protocol.saveMetaItem({
                        type: 'dashboard',
                        name: 'bad_dashboard',
                        item: invalid,
                    });
                } catch (e) { caught = e; }

                expect(caught?.code).toBe('INVALID_METADATA');
                expect(caught?.status).toBe(422);
                // [#28355] The refusal's own `denied` audit row is the only insert;
                // no `sys_metadata` row is written.
                expect((mockEngine.insert as any).mock.calls.map(([table, row]: any[]) => [table, row.code]))
                    // adr0112-ok: D6b — persisted audit column, its own vocabulary
                    .toEqual([['sys_metadata_audit', 'invalid_metadata']]);
            });

            it('validates types via the central spec registry (e.g. app)', async () => {
                // Every overlay-allowed built-in type now has a canonical Zod
                // schema registered in `getMetadataTypeSchema()`. The probe
                // breaks `label`, not `name`: an ungrammatical item name is
                // refused by the grammar door (commit 311433f6b, INVALID_REQUEST 400)
                // before the registry runs, so a bad name can no longer reach
                // — and therefore cannot prove — the schema gate under test.
                let caught: any;
                try {
                    await protocol.saveMetaItem({
                        type: 'app',
                        name: 'bad_app',
                        item: { name: 'bad_app', label: 123 }, // label violates z.string()
                    });
                } catch (e) { caught = e; }

                expect(caught?.code).toBe('INVALID_METADATA');
                expect(caught?.status).toBe(422);
                // [#28355] The refusal's own `denied` audit row is the only insert;
                // no `sys_metadata` row is written.
                expect((mockEngine.insert as any).mock.calls.map(([table, row]: any[]) => [table, row.code]))
                    // adr0112-ok: D6b — persisted audit column, its own vocabulary
                    .toEqual([['sys_metadata_audit', 'invalid_metadata']]);
            });

            it('accepts plural type strings (e.g. `views`, `dashboards`)', async () => {
                answerLooseRow(mockEngine, 'view', 'all_leads', { ...validView, label: 'Seeded' });
                await expect(
                    protocol.saveMetaItem({ type: 'views', name: 'all_leads', item: validView })
                ).resolves.toMatchObject({ success: true });
            });
        });
    });

    // ═══════════════════════════════════════════════════════════════
    // getMetaItem — registry-first, DB fallback
    // ═══════════════════════════════════════════════════════════════

    describe('getMetaItem', () => {
        it('should consult sys_metadata FIRST even when registry has the item (ADR-0005)', async () => {
            // ADR-0005 read order: sys_metadata (overlay) wins over the
            // artifact-loaded registry. Customer customizations must always
            // override factory defaults.
            registry.registerItem('app', sampleApp, 'name');

            const result = await protocol.getMetaItem({ type: 'app', name: 'test_app' });

            // Registry value is still returned (no overlay row exists),
            // but sys_metadata MUST have been queried — [#24371] in ONE read
            // of the item's active rows under both spellings.
            expect(result.item).toMatchObject(sampleApp);
            expect(mockEngine.find).toHaveBeenCalledWith('sys_metadata', expect.objectContaining({
                where: { type: { $in: ['app', 'apps'] }, name: 'test_app', state: 'active' },
            }));
        });

        it('should fall back to registry when no overlay row exists', async () => {
            registry.registerItem('app', sampleApp, 'name');
            mockEngine.findOne.mockResolvedValue(null);

            const result = await protocol.getMetaItem({ type: 'app', name: 'test_app' });

            expect(result.item).toMatchObject(sampleApp);
        });

        it('should return overlay row content from DB when present', async () => {
            mockEngine.find.mockResolvedValue([{
                type: 'app',
                name: 'test_app',
                state: 'active',
                metadata: JSON.stringify(sampleApp),
            }]);

            const result = await protocol.getMetaItem({ type: 'app', name: 'test_app' });

            expect(result.item).toMatchObject(sampleApp);
            // [#24371] The item's active rows, both spellings, in ONE read.
            expect(mockEngine.find).toHaveBeenCalledTimes(1);
            expect(mockEngine.find).toHaveBeenCalledWith('sys_metadata', {
                where: { type: { $in: ['app', 'apps'] }, name: 'test_app', state: 'active' },
                // [#21911] The platform store read carries the explicit system opt-in.
                context: { isSystem: true },
            });
        });

        it('should NOT hydrate registry after reading overlay (ADR-0005)', async () => {
            // The registry is reserved for artifact-loaded factory values.
            // Overlay reads stay ephemeral; the next read re-queries sys_metadata.
            mockEngine.findOne.mockResolvedValue({
                type: 'app',
                name: 'test_app',
                state: 'active',
                metadata: JSON.stringify(sampleApp),
            });

            await protocol.getMetaItem({ type: 'app', name: 'test_app' });

            const cached = registry.getItem('app', 'test_app');
            expect(cached).toBeUndefined();
        });

        it('should try alternate type name in DB when primary type not found', async () => {
            // Only an 'apps' row is stored: the canonical 'app' has none.
            mockEngine.find.mockResolvedValue([{
                type: 'apps',
                name: 'test_app',
                state: 'active',
                metadata: JSON.stringify(sampleApp),
            }]);

            const result = await protocol.getMetaItem({ type: 'app', name: 'test_app' });

            expect(result.item).toMatchObject(sampleApp);
            // [#24371] ONE overlay read, both spellings (the served row is the
            // canonical spelling's, else the other's, selected from it) —
            // and [#22114] then ONE head read at the SAVE's address (canonical
            // spelling, env-wide, package-unbound), which serves the read's
            // `version`. The row served here sits under the other spelling,
            // which no save writes, so that head is empty and `version` is null.
            expect(mockEngine.find.mock.calls.map(([table, opts]: any[]) => [table, opts?.where])).toEqual([
                ['sys_metadata', { type: { $in: ['app', 'apps'] }, name: 'test_app', state: 'active' }],
            ]);
            const heads = mockEngine.findOne.mock.calls.map(([table, opts]: any[]) => ({ table, where: opts?.where }));
            expect(heads).toHaveLength(1);
            expect(heads[0].table).toBe('sys_metadata');
            expect(heads[0].where).toMatchObject({
                type: 'app', name: 'test_app', state: 'active', package_id: null,
            });
            expect((result as any).version).toBeNull();
        });

        it('should return undefined item when not in registry or DB', async () => {
            mockEngine.findOne.mockResolvedValue(null);

            const result = await protocol.getMetaItem({ type: 'app', name: 'nonexistent' });

            expect(result.item).toBeUndefined();
        });

        // [#5532] REPLACED, not re-spelled. This slot used to read "should
        // handle DB errors gracefully and return undefined item": it fed
        // `new Error('DB down')` to the overlay read and asserted the answer
        // was an item-shaped `undefined`. That assertion passed because the
        // protocol swallowed the failure, and the emptiness then became
        // "Metadata item app/test_app not found" at `getMetaItemCached` —
        // an outage answered as a miss, which ADR-0110 D3 forbids and #5108
        // already fixed one layer down. "Gracefully" now means the ONE benign
        // reason; everything else is reported.
        it('an unreadable store is REPORTED, not answered as an absent item (#5532)', async () => {
            const outage = new Error('DB down');
            mockEngine.find.mockRejectedValue(outage);
            mockEngine.findOne.mockRejectedValue(outage);

            await expect(protocol.getMetaItem({ type: 'app', name: 'test_app' }))
                .rejects.toMatchObject({ status: 503, code: 'SERVICE_UNAVAILABLE' });
        });

        it('an UNPROVISIONED sys_metadata still degrades gracefully (#5532)', async () => {
            // The one benign read failure: no table means genuinely no overlay
            // rows, so the registry answer is the truth and first boot must not
            // explode. This is the half of the old test that was right.
            registry.registerItem('app', sampleApp, 'name' as any);
            mockEngine.find.mockRejectedValue(new Error('SQLITE_ERROR: no such table: sys_metadata'));
            mockEngine.findOne.mockRejectedValue(new Error('SQLITE_ERROR: no such table: sys_metadata'));

            const result = await protocol.getMetaItem({ type: 'app', name: 'test_app' });

            expect(result.item).toMatchObject(sampleApp);
            expect(result.type).toBe('app');
            expect(result.name).toBe('test_app');
        });

        it('MetadataService is consulted BEFORE SchemaRegistry (HMR re-register wins over stale registry)', async () => {
            // Regression test for the dev-mode HMR data-reload gap:
            // CLI watcher recompiles → POSTs /api/v1/dev/metadata-events →
            // MetadataPlugin re-registers via MetadataManager → only
            // MetadataService sees the new value. SchemaRegistry was
            // populated at boot via `loadMetadataFromService` and is NOT
            // invalidated. If the protocol checks the registry first, reads
            // return stale data. The fix: consult MetadataService first.
            const stale = { name: 'case', label: 'Service Workflow' };
            const fresh = { name: 'case', label: 'Service Workflow (HMR)' };

            registry.registerItem('view', stale, 'name' as any);

            const metadataService = {
                get: vi.fn().mockResolvedValue(fresh),
            };
            const servicesRegistry = new Map<string, any>([['metadata', metadataService]]);
            const protocolWithService = new ObjectStackProtocolImplementation(
                mockEngine,
                () => servicesRegistry,
            );

            mockEngine.findOne.mockResolvedValue(null); // no sys_metadata overlay

            const result = await protocolWithService.getMetaItem({ type: 'view', name: 'case' });

            expect(result.item).toMatchObject(fresh);
            // The third arg is the package-scoped resolution hint (ADR-0048),
            // undefined here since the request carries no packageId.
            expect(metadataService.get).toHaveBeenCalledWith('view', 'case', undefined);
        });

        it('falls back to SchemaRegistry when MetadataService returns undefined', async () => {
            const fromRegistry = { name: 'case', label: 'From Registry' };
            registry.registerItem('view', fromRegistry, 'name' as any);

            const metadataService = {
                get: vi.fn().mockResolvedValue(undefined),
            };
            const servicesRegistry = new Map<string, any>([['metadata', metadataService]]);
            const protocolWithService = new ObjectStackProtocolImplementation(
                mockEngine,
                () => servicesRegistry,
            );

            mockEngine.findOne.mockResolvedValue(null);

            const result = await protocolWithService.getMetaItem({ type: 'view', name: 'case' });

            expect(result.item).toMatchObject(fromRegistry);
        });

        it('resolves a same-name collision to the requesting package (ADR-0048 prefer-local)', async () => {
            // Two installed packages each ship `doc/intro`; the registry stores
            // them under composite keys `${packageId}:intro`. A single-item GET
            // carrying `packageId` must resolve to that package's own item.
            registry.registerItem('doc', { name: 'intro', content: '# Studio' }, 'name' as any, 'com.objectstack.studio');
            registry.registerItem('doc', { name: 'intro', content: '# Setup' }, 'name' as any, 'com.objectstack.setup');

            mockEngine.findOne.mockResolvedValue(null); // no sys_metadata overlay

            const studio = await protocol.getMetaItem({ type: 'doc', name: 'intro', packageId: 'com.objectstack.studio' });
            const setup = await protocol.getMetaItem({ type: 'doc', name: 'intro', packageId: 'com.objectstack.setup' });

            expect((studio.item as any).content).toBe('# Studio');
            expect((setup.item as any).content).toBe('# Setup');
        });

        it('package-scoped overlay read prefers the row owned by the requesting package (ADR-0048)', async () => {
            // sys_metadata holds two `doc/intro` rows differing only by package_id.
            // The overlay lookup must filter on package_id when one is supplied.
            const rows: Record<string, any> = {
                'com.objectstack.studio': { type: 'doc', name: 'intro', state: 'active', package_id: 'com.objectstack.studio', metadata: { name: 'intro', content: '# Studio overlay' } },
                'com.objectstack.setup': { type: 'doc', name: 'intro', state: 'active', package_id: 'com.objectstack.setup', metadata: { name: 'intro', content: '# Setup overlay' } },
            };
            // findOne(collection, query) — the package-scoped query carries
            // `package_id`; the package-less fallback query must miss (null).
            mockEngine.findOne.mockImplementation(async (_collection: string, query: any) =>
                query?.where?.package_id ? (rows[query.where.package_id] ?? null) : null,
            );
            // [#24371] The item's active rows are one `find`, and the served
            // row is selected from them by the same package-scoped `where`.
            mockEngine.find.mockImplementation(async (_collection: string, query: any) =>
                query?.where?.name === 'intro' && query?.where?.state === 'active' ? Object.values(rows) : [],
            );

            const studio = await protocol.getMetaItem({ type: 'doc', name: 'intro', packageId: 'com.objectstack.studio' });
            const setup = await protocol.getMetaItem({ type: 'doc', name: 'intro', packageId: 'com.objectstack.setup' });

            expect((studio.item as any).content).toBe('# Studio overlay');
            expect((setup.item as any).content).toBe('# Setup overlay');
        });

        it('should parse metadata JSON string from DB record', async () => {
            const complexData = { name: 'complex', nested: { value: 42 } };
            mockEngine.findOne.mockResolvedValue({
                type: 'object',
                name: 'complex',
                state: 'active',
                metadata: JSON.stringify(complexData),
            });
            // [#24371] The item's active rows are one `find` (both spellings).
            mockEngine.find.mockResolvedValue([{
                type: 'object',
                name: 'complex',
                state: 'active',
                metadata: JSON.stringify(complexData),
            }]);

            const result = await protocol.getMetaItem({ type: 'object', name: 'complex' });

            expect(result.item).toMatchObject(complexData);
        });

        it('should handle metadata already parsed as object from DB', async () => {
            mockEngine.findOne.mockResolvedValue({
                type: 'app',
                name: 'test_app',
                state: 'active',
                metadata: sampleApp, // already an object, not a string
            });
            // [#24371] The item's active rows are one `find` (both spellings).
            mockEngine.find.mockResolvedValue([{
                type: 'app',
                name: 'test_app',
                state: 'active',
                metadata: sampleApp, // already an object, not a string
            }]);

            const result = await protocol.getMetaItem({ type: 'app', name: 'test_app' });

            expect(result.item).toMatchObject(sampleApp);
        });
    });

    // ═══════════════════════════════════════════════════════════════
    // getMetaItemCached — locale-aware ETag (#1319)
    // ═══════════════════════════════════════════════════════════════
    //
    // The REST layer translates the response body AFTER this validator runs,
    // so the ETag must vary by locale — otherwise a language switch matches
    // the prior `If-None-Match` and returns a stale-locale 304.

    describe('getMetaItemCached locale-aware ETag', () => {
        const sampleObject = { name: 'customer', label: 'Customer' };

        beforeEach(() => {
            // Serve the item from a sys_metadata overlay row so the read
            // succeeds without tripping SchemaRegistry validation on a
            // deliberately-minimal object def.
            mockEngine.findOne.mockResolvedValue({
                type: 'object',
                name: 'customer',
                state: 'active',
                metadata: JSON.stringify(sampleObject),
            });
            // [#24371] The item's active rows are one `find` (both spellings).
            mockEngine.find.mockResolvedValue([{
                type: 'object',
                name: 'customer',
                state: 'active',
                metadata: JSON.stringify(sampleObject),
            }]);
        });

        it('produces distinct ETags for distinct locales', async () => {
            const en = await protocol.getMetaItemCached({ type: 'object', name: 'customer', locale: 'en' });
            const zh = await protocol.getMetaItemCached({ type: 'object', name: 'customer', locale: 'zh-CN' });
            expect(en.etag?.value).toBeTruthy();
            expect(zh.etag?.value).toBeTruthy();
            expect(en.etag?.value).not.toBe(zh.etag?.value);
        });

        it('returns a fresh 200 (not 304) when the cached ETag is from another locale', async () => {
            const en = await protocol.getMetaItemCached({ type: 'object', name: 'customer', locale: 'en' });
            // Client re-requests after switching to zh-CN, replaying the en ETag.
            const zh = await protocol.getMetaItemCached({
                type: 'object',
                name: 'customer',
                locale: 'zh-CN',
                cacheRequest: { ifNoneMatch: `"${en.etag?.value}"` },
            });
            expect(zh.notModified).toBe(false);
            expect(zh.data).toBeDefined();
        });

        it('still returns 304 when the same locale revalidates with a matching ETag', async () => {
            const first = await protocol.getMetaItemCached({ type: 'object', name: 'customer', locale: 'zh-CN' });
            const second = await protocol.getMetaItemCached({
                type: 'object',
                name: 'customer',
                locale: 'zh-CN',
                cacheRequest: { ifNoneMatch: `"${first.etag?.value}"` },
            });
            expect(second.notModified).toBe(true);
        });

        it('returns a revalidate-always cache-control with no max-age TTL', async () => {
            // Metadata is invalidated by publish, so freshness must be gated by
            // the ETag validator — not a TTL. A `max-age` here pinned a stale
            // schema (e.g. the AI-build "New" form showing pre-publish fields)
            // for up to an hour with no revalidation in between. `private` also
            // keeps per-tenant metadata out of shared CDN/proxy caches.
            const res = await protocol.getMetaItemCached({ type: 'object', name: 'customer' });
            expect(res.notModified).toBe(false);
            expect(res.cacheControl?.directives).toEqual(['private', 'no-cache']);
            expect(res.cacheControl?.maxAge).toBeUndefined();
            expect(res.cacheControl?.directives).not.toContain('max-age');
        });
    });

    // ═══════════════════════════════════════════════════════════════
    // getMetaItems — registry-first, DB fallback
    // ═══════════════════════════════════════════════════════════════

    describe('getMetaItems', () => {
        it('should return items from SchemaRegistry and still consult DB for seeded entries', async () => {
            registry.registerItem('app', sampleApp, 'name');
            registry.registerItem('app', { name: 'app2', label: 'App 2' }, 'name');
            // DB has no extra rows for this type — registry entries must still
            // be returned unchanged.
            mockEngine.find.mockResolvedValue([]);

            const result = await protocol.getMetaItems({ type: 'app' });

            expect(result.items).toHaveLength(2);
            // DB *is* queried (always-merge semantics) so seeded metadata
            // surfaces even when the registry already has unrelated items.
            expect(mockEngine.find).toHaveBeenCalledWith('sys_metadata', {
                where: { type: 'app', state: 'active' },
                // [#21911] The platform store read carries the explicit system opt-in.
                context: { isSystem: true },
            });
        });

        it('serves _packageId/_provenance for items registered with a source package id', async () => {
            // Package-shipped item — registered with its real package id, as
            // the engine manifest path and the metadata-service sync both do.
            registry.registerItem('page', { name: 'pkg_page', label: 'Pkg Page' }, 'name', 'com.example.crm');
            // Runtime-authored item — no package id, must stay unstamped so
            // clients can tell the two apart (objectui NavigationSyncEffect).
            registry.registerItem('page', { name: 'user_page', label: 'User Page' }, 'name');
            mockEngine.find.mockResolvedValue([]);

            const result = await protocol.getMetaItems({ type: 'page' });

            const pkgPage = result.items.find((i: any) => i.name === 'pkg_page');
            expect(pkgPage._packageId).toBe('com.example.crm');
            expect(pkgPage._provenance).toBe('package');

            const userPage = result.items.find((i: any) => i.name === 'user_page');
            expect(userPage._packageId).toBeUndefined();
            expect(userPage._provenance).toBeUndefined();
        });

        it('keeps each colliding item\'s own _packageId on the list (ADR-0048)', async () => {
            // Two installed packages ship `page/home`. The list decorate step
            // grafts artifact protection per item; that lookup must be scoped to
            // EACH item's owning package, or both rows inherit the first-match
            // package's `_packageId` and the frontend prefer-local (which filters
            // by `_packageId`) can no longer tell them apart.
            registry.registerItem('page', { name: 'home', label: 'Acme Home' }, 'name', 'com.acme.crm');
            registry.registerItem('page', { name: 'home', label: 'Globex Home' }, 'name', 'com.globex.crm');
            mockEngine.find.mockResolvedValue([]);

            const result = await protocol.getMetaItems({ type: 'page' });
            const homes = result.items.filter((i: any) => i.name === 'home');

            expect(homes).toHaveLength(2);
            const byPkg = Object.fromEntries(homes.map((h: any) => [h._packageId, h.label]));
            expect(byPkg['com.acme.crm']).toBe('Acme Home');
            expect(byPkg['com.globex.crm']).toBe('Globex Home');
        });

        it('keeps both colliding rows when EACH package has its own sys_metadata overlay (ADR-0048 #1828)', async () => {
            // [ADR-0131 D6] `dashboard`, a regime-O type: an environment overlay of a
            // packaged `page` is sealed content now, which no read serves.
            // The #1828 gap: two installed packages ship `page/home` AND each has
            // a package-scoped sys_metadata overlay. The DB-overlay merge deduped
            // by bare `name`, collapsing the two rows to one (last-write-wins).
            // Each overlay must merge onto its OWN package's entry → two rows.
            registry.registerItem('dashboard', { name: 'home', label: 'Acme (artifact)' }, 'name', 'com.acme.crm');
            registry.registerItem('dashboard', { name: 'home', label: 'Globex (artifact)' }, 'name', 'com.globex.crm');
            mockEngine.find.mockResolvedValue([
                { type: 'dashboard', name: 'home', state: 'active', package_id: 'com.acme.crm', metadata: JSON.stringify({ name: 'home', label: 'Acme (overlay)' }) },
                { type: 'dashboard', name: 'home', state: 'active', package_id: 'com.globex.crm', metadata: JSON.stringify({ name: 'home', label: 'Globex (overlay)' }) },
            ]);

            const result = await protocol.getMetaItems({ type: 'dashboard' });
            const homes = (result.items as any[]).filter((i) => i.name === 'home');

            expect(homes).toHaveLength(2);
            const byPkg = Object.fromEntries(homes.map((h: any) => [h._packageId, h.label]));
            // Overlay wins over the artifact, and neither package collapses.
            expect(byPkg['com.acme.crm']).toBe('Acme (overlay)');
            expect(byPkg['com.globex.crm']).toBe('Globex (overlay)');
        });

        it('keeps both colliding rows when NEITHER package ships an artifact — overlay-only (ADR-0048 #1828)', async () => {
            // The case unit tests missed and dogfooding caught: two packages with
            // ONLY a sys_metadata overlay each (NO registered artifact — registry
            // stays empty for `page`). The list-decorate step grafts each row's
            // artifact via getArtifactItem(type, name, <row's own package>); with no
            // composite artifact it must NOT fall back to the OTHER package's
            // bare-key hydrated overlay, or both rows get stamped with the
            // last-hydrated package's `_packageId` (the exact provenance bug the
            // getArtifactItem package-scope fix closes).
            mockEngine.find.mockResolvedValue([
                { type: 'page', name: 'home', state: 'active', package_id: 'com.acme.crm', metadata: JSON.stringify({ name: 'home', label: 'Acme home' }) },
                { type: 'page', name: 'home', state: 'active', package_id: 'com.globex.crm', metadata: JSON.stringify({ name: 'home', label: 'Globex home' }) },
            ]);

            const result = await protocol.getMetaItems({ type: 'page' });
            const homes = (result.items as any[]).filter((i) => i.name === 'home');

            expect(homes).toHaveLength(2);
            const byPkg = Object.fromEntries(homes.map((h: any) => [h._packageId, h.label]));
            // Each row keeps its OWN package — not both stamped with one id.
            expect(byPkg['com.acme.crm']).toBe('Acme home');
            expect(byPkg['com.globex.crm']).toBe('Globex home');
        });

        it('single-package env-wide (package-less) overlay still overlays the artifact (ADR-0005 unchanged, #1828)', async () => {
            // [ADR-0131 D6] `dashboard`, a regime-O type: an environment overlay of a
            // packaged `page` is sealed content now, which no read serves.
            // A package-less overlay (package_id IS NULL) must still WIN over the
            // one artifact it customizes and stay a single row — the package-aware
            // merge must not split a global overlay off from its lone artifact.
            registry.registerItem('dashboard', { name: 'home', label: 'Artifact' }, 'name', 'com.acme.crm');
            mockEngine.find.mockResolvedValue([
                { type: 'dashboard', name: 'home', state: 'active', package_id: null, metadata: JSON.stringify({ name: 'home', label: 'Customized' }) },
            ]);

            const result = await protocol.getMetaItems({ type: 'dashboard' });
            const homes = (result.items as any[]).filter((i) => i.name === 'home');

            expect(homes).toHaveLength(1);
            expect(homes[0].label).toBe('Customized');          // overlay wins (ADR-0005)
            expect(homes[0]._packageId).toBe('com.acme.crm');   // provenance retained
        });

        it('keeps both colliding rows from the MetadataService baseline (ADR-0048 #1828)', async () => {
            // Third merge site: two packages contribute a runtime `agent/assistant`
            // via MetadataService. The merge deduped by bare name, dropping one.
            const metadataService = {
                list: vi.fn().mockResolvedValue([
                    { name: 'assistant', label: 'Acme Assistant', _packageId: 'com.acme.crm' },
                    { name: 'assistant', label: 'Globex Assistant', _packageId: 'com.globex.crm' },
                ]),
            };
            const services = new Map<string, any>([['metadata', metadataService]]);
            const scoped = new ObjectStackProtocolImplementation(mockEngine, () => services);
            mockEngine.find.mockResolvedValue([]);

            const result = await scoped.getMetaItems({ type: 'agent' });
            const agents = (result.items as any[]).filter((i) => i.name === 'assistant');

            expect(agents).toHaveLength(2);
            const byPkg = Object.fromEntries(agents.map((a: any) => [a._packageId, a.label]));
            expect(byPkg['com.acme.crm']).toBe('Acme Assistant');
            expect(byPkg['com.globex.crm']).toBe('Globex Assistant');
        });

        it('should fall back to DB when registry is empty for type', async () => {
            mockEngine.find.mockResolvedValue([
                {
                    type: 'app',
                    name: 'test_app',
                    state: 'active',
                    metadata: JSON.stringify(sampleApp),
                }
            ]);

            const result = await protocol.getMetaItems({ type: 'app' });

            expect(result.items).toHaveLength(1);
            expect(result.items[0]).toMatchObject(sampleApp);
            expect(mockEngine.find).toHaveBeenCalledWith('sys_metadata', {
                where: { type: 'app', state: 'active' },
                // [#21911] The platform store read carries the explicit system opt-in.
                context: { isSystem: true },
            });
        });

        it('should hydrate registry after DB fallback for getMetaItems', async () => {
            mockEngine.find.mockResolvedValue([
                {
                    type: 'app',
                    name: 'test_app',
                    state: 'active',
                    metadata: JSON.stringify(sampleApp),
                }
            ]);

            await protocol.getMetaItems({ type: 'app' });

            // Should now be in registry
            const cached = registry.getItem('app', 'test_app');
            // [#16702] `_provenance: 'org'` is the SERVER's own sentence about
            // every `sys_metadata` row, stated by the shared hydrator on a copy
            // before the artifact envelope is merged — the same statement the
            // `object` branch below has always made. Asserted explicitly rather
            // than relaxed to `toMatchObject`, so an UNEXPECTED extra key still
            // reds this pin.
            expect(cached).toEqual({ ...sampleApp, _provenance: 'org' });
        });

        it('should try alternate type name in DB when primary type has no records', async () => {
            mockEngine.find
                .mockResolvedValueOnce([]) // 'app' returns nothing
                .mockResolvedValueOnce([ // 'apps' returns results
                    { type: 'apps', name: 'test_app', state: 'active', metadata: JSON.stringify(sampleApp) }
                ]);

            const result = await protocol.getMetaItems({ type: 'app' });

            expect(result.items).toHaveLength(1);
            expect(mockEngine.find).toHaveBeenCalledTimes(2);
        });

        it('should return empty items array when DB also has no records', async () => {
            mockEngine.find.mockResolvedValue([]);

            const result = await protocol.getMetaItems({ type: 'app' });

            expect(result.items).toHaveLength(0);
        });

        // [#5532] REPLACED — the plural twin of the singular case above. The old
        // slot ("should handle DB errors gracefully and return empty items")
        // asserted that an unreadable store lists nothing, which is the exact
        // answer #5089/#5108 call dangerous: every consumer that gates on a
        // DECLARED SET reads "zero declarations" as "the author declared none".
        it('an unreadable store is REPORTED, not listed as an empty type (#5532)', async () => {
            mockEngine.find.mockRejectedValue(new Error('DB down'));

            await expect(protocol.getMetaItems({ type: 'app' }))
                .rejects.toMatchObject({ status: 503, code: 'SERVICE_UNAVAILABLE' });
        });

        it('an UNPROVISIONED sys_metadata still lists what the registry holds (#5532)', async () => {
            registry.registerItem('app', sampleApp, 'name' as any);
            mockEngine.find.mockRejectedValue(new Error('SQLITE_ERROR: no such table: sys_metadata'));

            const result = await protocol.getMetaItems({ type: 'app' });

            expect(result.items).toHaveLength(1);
            expect(result.type).toBe('app');
        });

        it('should preserve sys_metadata overlay over MetadataService.list() baseline', async () => {
            // Regression: previously the MetadataService merge loop called
            // `itemMap.set(entry.name, entry)` unconditionally, blowing away
            // the customization overlay that had just been merged from
            // sys_metadata. Result: edits saved by the user disappeared from
            // every list endpoint on the next refresh (the detail endpoint
            // kept working because it uses a different code path). See
            // commit history around getMetaItems / MetadataService merge.
            const overlayDashboard = { name: 'sales_dashboard', label: 'Customized', columns: 9 };
            const baselineDashboard = { name: 'sales_dashboard', label: 'Original', columns: 12 };

            mockEngine.find.mockResolvedValue([
                {
                    type: 'dashboard',
                    name: 'sales_dashboard',
                    state: 'active',
                    metadata: JSON.stringify(overlayDashboard),
                }
            ]);

            const metadataService = {
                list: vi.fn().mockResolvedValue([baselineDashboard]),
            };
            const services = new Map<string, any>();
            services.set('metadata', metadataService);
            const scopedProtocol = new ObjectStackProtocolImplementation(
                mockEngine,
                () => services,
            );

            const result = await scopedProtocol.getMetaItems({ type: 'dashboard' });

            expect(result.items).toHaveLength(1);
            // Overlay wins; the artifact baseline must NOT overwrite it.
            expect(result.items[0]).toMatchObject(overlayDashboard);
            expect(metadataService.list).toHaveBeenCalledWith('dashboard');
        });
    });

    // ═══════════════════════════════════════════════════════════════
    // ADR-0029 D7 — navigation contributions reach the serving path
    //
    // Regression: the setup app is a shell of empty group anchors; menu
    // entries are injected as navigation contributions and merged lazily on
    // read. `registry.getApp` / `getAllApps` did the merge, but the REST app
    // endpoints read through `protocol.getMetaItems` / `getMetaItem`, which
    // returned the raw shell — leaving every Setup menu group empty.
    // ═══════════════════════════════════════════════════════════════

    describe('app navigation contributions (ADR-0029 D7)', () => {
        const shellApp = {
            name: 'setup',
            label: 'Setup',
            navigation: [
                { id: 'group_diagnostics', type: 'group', label: 'Diagnostics', children: [] },
            ],
        };

        const contribution = {
            app: 'setup',
            group: 'group_diagnostics',
            priority: 100,
            items: [{ id: 'nav_audit_logs', type: 'object', label: 'Audit Logs', objectName: 'sys_audit_log' }],
        };

        it('getMetaItems({type:"app"}) merges contributions into the served app', async () => {
            registry.registerItem('app', shellApp, 'name');
            registry.registerAppNavContribution(contribution, 'platform-objects');

            const result = await protocol.getMetaItems({ type: 'app' });

            const setup = (result.items as any[]).find((a) => a.name === 'setup');
            expect(setup).toBeDefined();
            const group = setup.navigation.find((g: any) => g.id === 'group_diagnostics');
            expect(group.children).toHaveLength(1);
            expect(group.children[0].id).toBe('nav_audit_logs');
            // The stored shell is never mutated — repeated reads stay idempotent.
            expect((registry.getItem('app', 'setup') as any).navigation[0].children).toHaveLength(0);
        });

        it('getMetaItem({type:"app"}) merges contributions for a single-app fetch', async () => {
            registry.registerItem('app', shellApp, 'name');
            registry.registerAppNavContribution(contribution, 'platform-objects');

            const result = await protocol.getMetaItem({ type: 'app', name: 'setup' });

            const group = (result.item as any).navigation.find((g: any) => g.id === 'group_diagnostics');
            expect(group.children).toHaveLength(1);
            expect(group.children[0].id).toBe('nav_audit_logs');
        });
    });

    // ═══════════════════════════════════════════════════════════════
    // loadMetaFromDb — startup hydration
    // ═══════════════════════════════════════════════════════════════

    describe('loadMetaFromDb', () => {
        it('should load all active records from DB into SchemaRegistry', async () => {
            const app2 = { name: 'app2', label: 'App 2' };
            mockEngine.find.mockResolvedValue([
                { type: 'app', name: 'test_app', state: 'active', metadata: JSON.stringify(sampleApp) },
                { type: 'app', name: 'app2', state: 'active', metadata: JSON.stringify(app2) },
            ]);

            const result = await protocol.loadMetaFromDb();

            expect(result.loaded).toBe(2);
            expect(result.errors).toBe(0);

            // [#16702] `_provenance: 'org'` is the SERVER's own sentence about
            // every `sys_metadata` row, stated by the shared hydrator on a copy
            // before the artifact envelope is merged — the same statement the
            // `object` branch below has always made. Asserted explicitly rather
            // than relaxed to `toMatchObject`, so an UNEXPECTED extra key still
            // reds this pin.
            expect(registry.getItem('app', 'test_app')).toEqual({ ...sampleApp, _provenance: 'org' });
            expect(registry.getItem('app', 'app2')).toEqual({ ...app2, _provenance: 'org' });
        });

        it('should query only active state records', async () => {
            mockEngine.find.mockResolvedValue([]);

            await protocol.loadMetaFromDb();

            expect(mockEngine.find).toHaveBeenCalledWith('sys_metadata', {
                where: { state: 'active' }
            });
        });

        it('should count parse errors and continue loading other records', async () => {
            mockEngine.find.mockResolvedValue([
                { type: 'app', name: 'test_app', state: 'active', metadata: JSON.stringify(sampleApp) },
                { type: 'object', name: 'bad', state: 'active', metadata: 'not-valid-json{{{' },
            ]);

            const result = await protocol.loadMetaFromDb();

            expect(result.loaded).toBe(1);
            expect(result.errors).toBe(1);
        });

        it('should return loaded=0 errors=0 when DB returns empty results', async () => {
            mockEngine.find.mockResolvedValue([]);

            const result = await protocol.loadMetaFromDb();

            expect(result.loaded).toBe(0);
            expect(result.errors).toBe(0);
        });

        it('should gracefully skip DB hydration when DB is unavailable', async () => {
            mockEngine.find.mockRejectedValue(new Error('Connection refused'));

            const result = await protocol.loadMetaFromDb();

            expect(result.loaded).toBe(0);
            expect(result.errors).toBe(0);
        });

        it('should handle metadata already parsed as an object (not string)', async () => {
            mockEngine.find.mockResolvedValue([
                { type: 'app', name: 'test_app', state: 'active', metadata: sampleApp }, // object, not string
            ]);

            const result = await protocol.loadMetaFromDb();

            expect(result.loaded).toBe(1);
            expect(result.errors).toBe(0);
            // [#16702] `_provenance: 'org'` is the SERVER's own sentence about
            // every `sys_metadata` row, stated by the shared hydrator on a copy
            // before the artifact envelope is merged — the same statement the
            // `object` branch below has always made. Asserted explicitly rather
            // than relaxed to `toMatchObject`, so an UNEXPECTED extra key still
            // reds this pin.
            expect(registry.getItem('app', 'test_app')).toEqual({ ...sampleApp, _provenance: 'org' });
        });

        it('should load records of different types', async () => {
            // systemFields:false avoids the auto-injected audit field set so
            // the registry stores the exact object we passed in for a tight
            // equality assertion.
            const objDef = { name: 'task', label: 'Task', fields: {}, systemFields: false };
            mockEngine.find.mockResolvedValue([
                { type: 'app', name: 'test_app', state: 'active', metadata: JSON.stringify(sampleApp) },
                { type: 'object', name: 'task', state: 'active', metadata: JSON.stringify(objDef) },
            ]);

            const result = await protocol.loadMetaFromDb();

            expect(result.loaded).toBe(2);
            // [#16702] `_provenance: 'org'` is the SERVER's own sentence about
            // every `sys_metadata` row, stated by the shared hydrator on a copy
            // before the artifact envelope is merged — the same statement the
            // `object` branch below has always made. Asserted explicitly rather
            // than relaxed to `toMatchObject`, so an UNEXPECTED extra key still
            // reds this pin.
            expect(registry.getItem('app', 'test_app')).toEqual({ ...sampleApp, _provenance: 'org' });
            // Object schemas pass through registerObject -> applyProtection (ADR-0010 §3.7),
            // which stamps the internal `_packageId`/`_provenance` envelope markers used by
            // listItems() filtering, the HTTP dispatcher and the runtime. Those are an
            // intentional, system-wide concern — assert the author-supplied shape is preserved
            // rather than demanding strict equality against them.
            expect(registry.getItem('object', 'task')).toMatchObject(objDef);
        });
    });

    // ═══════════════════════════════════════════════════════════════
    // Discovery — metadata service status
    // ═══════════════════════════════════════════════════════════════

    describe('getDiscovery - metadata service status', () => {
        it('should report metadata service as available (not degraded)', async () => {
            const discovery = await protocol.getDiscovery();

            expect(discovery.services.metadata).toBeDefined();
            expect(discovery.services.metadata.enabled).toBe(true);
            expect(discovery.services.metadata.status).toBe('available');
            expect(discovery.services.metadata.message).toBeUndefined();
        });
    });

    // ═══════════════════════════════════════════════════════════════
    // ADR-0005 PR-10d.7 — two-tier metadata authorization model.
    //
    // For types declaring `allowEnvironmentOverlay:false, allowRuntimeCreate:true`
    // (hook, trigger, validation), the per-item provenance decides:
    //
    //  • Item exists in the SchemaRegistry tagged with `_packageId`
    //    (i.e. shipped from a code package)   →   write rejected with 403
    //                                              not_overridable.
    //  • Item does NOT exist as a packaged artifact (registry miss OR
    //    registry hit with no `_packageId`)   →   write accepted; persists
    //                                              to sys_metadata as a
    //                                              user-created DB item.
    //
    // Verifies the security boundary (artifact-shipped code is never
    // mutable at runtime) while restoring the "I can author my own hooks"
    // capability the spec always intended.
    // ═══════════════════════════════════════════════════════════════

    describe('two-tier authorization (PR-10d.7)', () => {
        let scoped: ObjectStackProtocolImplementation;

        beforeEach(() => {
            // Project-kernel mode (environmentId set) so the gate engages.
            scoped = new ObjectStackProtocolImplementation(
                mockEngine,
                undefined,
                'env_alpha',
            );
        });

        it('rejects modifying an artifact-backed hook with not_overridable', async () => {
            // Simulate the artifact loader having registered a code-shipped
            // hook. The `_packageId` tag is the trusted artifact-origin
            // marker (set by registerItem when called with a packageId).
            registry.registerItem(
                'hook',
                { name: 'shipped_hook', object: 'case', events: ['beforeUpdate'] },
                'name' as any,
                'crm-plugin',
            );

            await expect(
                scoped.saveMetaItem({
                    type: 'hook',
                    name: 'shipped_hook',
                    // [#21689] A body-carrying hook, so the refusal measured is
                    // the provenance gate's and no other gate's: the door also
                    // refuses a hook with no `body`.
                    item: { name: 'shipped_hook', object: 'case', events: ['beforeInsert'], body: { language: 'js', source: 'return;' } },
                }),
            ).rejects.toMatchObject({
                code: 'NOT_OVERRIDABLE',
                status: 403,
            });
        });

        it('accepts brand-new hook (no artifact at this name)', async () => {
            mockEngine.findOne.mockResolvedValue(null);

            const result = await scoped.saveMetaItem({ packageId: PKG,
                type: 'hook',
                name: 'my_user_hook',
                // [#21689] With a `body`: the door refuses a hook without one.
                item: { name: 'my_user_hook', object: 'case', events: ['beforeUpdate'], body: { language: 'js', source: 'return;' } },
            });

            expect(result.success).toBe(true);
            expect(mockEngine.insert).toHaveBeenCalled();
        });

        it('accepts editing an existing DB-only hook (no artifact)', async () => {
            // DB-only items: the seeder / prior saveMetaItem may rehydrate
            // them into the registry without a packageId. Such items must
            // still be editable.
            registry.registerItem(
                'hook',
                { name: 'my_user_hook', object: 'case', events: ['beforeUpdate'] },
                'name' as any,
            ); // no packageId arg — DB-rehydration parity
            // [#38174] …and its package-less row is stored (a package-less
            // CREATE is refused, ADR-0070 D1; this edit of it runs in place).
            answerLooseRow(mockEngine, 'hook', 'my_user_hook', { name: 'my_user_hook', object: 'case', events: ['beforeUpdate'], body: { language: 'js', source: 'return;' } });

            const result = await scoped.saveMetaItem({
                type: 'hook',
                name: 'my_user_hook',
                // [#21689] With a `body`: the door refuses a hook without one.
                item: { name: 'my_user_hook', object: 'case', events: ['beforeInsert', 'beforeUpdate'], body: { language: 'js', source: 'return;' } },
            });

            expect(result.success).toBe(true);
        });

        // `validation` used to ride along here; #4509 retired the kind
        // (ADR-0088), so `seed` — still registry-default allowRuntimeCreate —
        // stands in as the second case.
        //
        // [#8421] …and `trigger` followed it out on 2026-08-15, for the same
        // reason and by the same rule. ADR-0088 retired that kind too
        // (`'trigger'` returns ZERO hits in `packages/spec/src/kernel/`), so it
        // never had the registry entry this case's title claims for it: it was
        // green through the "no static registry entry ⇒ assume plugin-declared
        // ⇒ writable" fall-through, i.e. through the hole #8421 closed, while
        // reading as a pin on the declared `allowRuntimeCreate` tier. Debt
        // regardless of that card's ruling. REPLACED, not deleted — `mapping`
        // really does declare `allowEnvironmentOverlay: false, allowRuntimeCreate:
        // true` — so the tier keeps a live specimen.
        it('accepts brand-new mapping and seed (allowRuntimeCreate:true)', async () => {
            mockEngine.findOne.mockResolvedValue(null);
            // [#34864] The seed's object exists: the save door refuses a seed
            // whose object nothing resolves.
            registry.registerObject({ name: 'case', label: 'Case', fields: { name: { type: 'text', label: 'Name' } } } as never);

            const mappingResult = await scoped.saveMetaItem({ packageId: PKG,
                type: 'mapping',
                name: 'my_mapping',
                item: {
                    name: 'my_mapping',
                    targetObject: 'case',
                    fieldMapping: [{ source: 'Title', target: 'title' }],
                },
            });
            const seedResult = await scoped.saveMetaItem({ packageId: PKG,
                type: 'seed',
                name: 'my_seed',
                item: { object: 'case', records: [] },
            });

            expect(mappingResult.success).toBe(true);
            expect(seedResult.success).toBe(true);
        });

        it('rejects brand-new queue with not_creatable (allowRuntimeCreate:false)', async () => {
            // `queue` has BOTH flags false → no runtime authoring allowed. The
            // specimen was `agent`, then `job`, until ADR-0164 D1 and ADR-0153
            // D11 made them runtime-creatable; ADR-0088 retired the `function` kind before that.
            await expect(
                scoped.saveMetaItem({
                    type: 'queue',
                    name: 'my_queue',
                    item: { name: 'my_queue', label: 'My Queue' },
                }),
            ).rejects.toMatchObject({
                code: 'NOT_CREATABLE',
                status: 403,
            });
        });

        // ───────────────────────────────────────────────────────────────
        // Regression: plugin-registered types (no static registry entry)
        //
        // `theme`, `connector`, `sharing_rule`, `webhook`, `analytics_cube`,
        // `rag_pipeline` had no `DEFAULT_METADATA_TYPE_REGISTRY` entry at all
        // — they reach `/meta` through the static URL-spelling contract's
        // manifest limb instead. `getMetaTypes()` advertises them as writable
        // and the write gate must agree, otherwise users see "writable" types
        // 403 on save.
        //
        // Before fix: gate keyed off the static registry only, rejecting
        // these 10+ types with not_creatable / 403.
        //
        // [#8421, maintainer ruling 2026-08-15] ⚠️ THE SET SHRANK, and the two
        // halves must not be conflated again. `data`, `package`, `kind` and
        // `policy` used to ride this same "no static entry ⇒ writable"
        // fall-through, but they are in NEITHER half of the static contract:
        // they are live `SchemaRegistry` keys an ordinary `registerApp`
        // produces (seed datasets, package rows, kind descriptors), and nothing
        // ever honoured a runtime create on one. The ruling — verbatim,
        // untranslated: 暂时不考虑让插件申明新的元数据类型 — retired the premise
        // that an unrecognised name might be a kind some plugin declared, so
        // both doors now read the same static contract: `GET /meta/types` stops
        // advertising those four, and the mint door refuses them. The six above
        // are unaffected, which is the discriminating fact this pair of cases
        // exists to hold; `暂时` is a CURRENT posture, so see
        // `getMetaTypes()`'s synthesis comment in `@objectstack/metadata-protocol`
        // before concluding the possibility was never entertained.
        //
        // [#5271] `api` LEFT this list — it now has a static registry entry.
        // Its specimen was REPLACED rather than re-spelled: leaving it here
        // would have kept the assertion green through the *other* branch of
        // `isRuntimeCreateAllowed` (statically registered with
        // `allowRuntimeCreate: true`) while the test claimed to prove the
        // "no static entry" fall-through.
        //
        // [#6245] `webhook` left it too, for the SAME reason and by the same
        // rule — but note the difference from `api`: webhook/connector/
        // sharing_rule gained a SCHEMA, not a registry entry, so they still
        // take this test's "no static entry" branch for AUTHORIZATION. What
        // they no longer do is accept any JSON, which is what disqualifies the
        // old specimen: its body (`events`, an alias of `triggers`, plus the
        // non-enum trigger `'x.created'`) is spec-INVALID and now 422s. Kept
        // here it would have flipped this test red for a reason that has
        // nothing to do with what it proves.
        //
        // [commit 2306a765c] `theme` left it by exactly the webhook rule: it gained a
        // SCHEMA (not a registry entry), and the old specimen body
        // (`tokens: {}` — an alias of `customVars`, with the required `colors`
        // missing) is spec-INVALID and now 422s. `analytics_cube` was bound in
        // the same change. Of the six URL-map-only kinds, `rag_pipeline` was
        // then the ONLY one that resolved no schema (it has no stack collection
        // to take one from — #6242 row 2), so it carried the pure
        // no-schema fall-through control below (until its own retirement, next
        // paragraph). Each newly-bound type's own
        // behaviour, door and 422 both, is pinned in the tests below.
        //
        // [commit 35ad101bc] `theme` then left the CONTRACT ITSELF (ADR-0049 — the
        // `themes` carrier and `ThemeSchema` retired; the `themes: 'theme'`
        // fold left `PLURAL_TO_SINGULAR`), so it is no longer a URL-map-only
        // kind at all: both halves of its old pair now earn the #8421
        // unrecognised refusal, pinned once below; `webhook` carries the
        // two-halves door pin for the class.
        //
        // `rag_pipeline` then left the contract the same way: its
        // `ragPipelines` listing row was retired from `PLURAL_TO_SINGULAR`
        // (ADR-0049 — no stack could ever declare the collection), so the
        // no-schema fall-through control it carried here has no URL-map-only
        // specimen left. The control below keeps its point — a kind with no
        // static registry entry is still created through the plugin path — on
        // `connector` with a spec-valid body, and `rag_pipeline`'s own exit is
        // pinned as a CHANGED BEHAVIOUR case right after it.
        // ───────────────────────────────────────────────────────────────

        it('accepts brand-new plugin-registered type (no static registry entry)', async () => {
            mockEngine.findOne.mockResolvedValue(null);

            const result = await scoped.saveMetaItem({ packageId: PKG,
                type: 'connector',
                name: 'my_plugin_kind_item',
                item: { name: 'my_plugin_kind_item', label: 'Test', type: 'api' },
            });

            expect(result.success).toBe(true);
        });

        it('CHANGED BEHAVIOUR — `rag_pipeline` is no longer one of them (its listing row retired)', async () => {
            mockEngine.findOne.mockResolvedValue(null);

            // ADR-0112 — code AND status, never "it threw".
            await expect(
                scoped.saveMetaItem({
                    type: 'rag_pipeline',
                    name: 'my_pipeline',
                    item: { name: 'my_pipeline', label: 'Test' },
                }),
            ).rejects.toMatchObject({
                code: 'INVALID_REQUEST',
                status: 400,
            });
            expect(mockEngine.insert).not.toHaveBeenCalled();
        });

        it('[#8421] CHANGED BEHAVIOUR — `policy` is no longer one of them', async () => {
            // The half of the old specimen pair that the 2026-08-15 ruling
            // moved. `policy` is not in the static registry AND not in the URL
            // spelling contract, so it was never a kind the platform carried —
            // only a name the old fall-through could not tell apart from one.
            // Its own case rather than an edit to the assertion above, so the
            // narrowing is visible to a reviewer instead of inferred from a
            // deleted line, and so the `theme` half above stays a pure control:
            // if a future change breaks the URL-map-only kinds, that case
            // goes red on its own rather than being masked by this one.
            mockEngine.findOne.mockResolvedValue(null);

            // ADR-0112 — code AND status, never "it threw".
            await expect(
                scoped.saveMetaItem({
                    type: 'policy',
                    name: 'my_policy',
                    item: { name: 'my_policy', label: 'Test' },
                }),
            ).rejects.toMatchObject({
                code: 'INVALID_REQUEST',
                status: 400,
            });

            // …and the refusal is the one this card is about — it names the
            // type and says the platform has none such — not the #7894 spelling
            // verdict, which cannot fire here (`policy` is a misspelling of
            // nothing) and offers no replacement spelling.
            await expect(
                scoped.saveMetaItem({
                    type: 'policy',
                    name: 'my_policy',
                    item: { name: 'my_policy', label: 'Test' },
                }),
            ).rejects.toThrow(/'policy' is not a metadata type/);

            // Nothing is persisted — the whole point is that no namespace is
            // minted under a type nothing reads.
            expect(mockEngine.insert).not.toHaveBeenCalled();
        });

        // ───────────────────────────────────────────────────────────────
        // [#6245] `webhook` / `connector` / `sharing_rule` — the write door is
        // UNCHANGED, the shape check is new. Same shape as the `api` pair
        // below, and asserted the same way: a change that quietly CLOSED the
        // door would fail the "accepts" half, which is why both halves are
        // pinned per type rather than just the 422.
        //
        // These three resolve a schema WITHOUT a `DEFAULT_METADATA_TYPE_REGISTRY`
        // entry, so `isRuntimeCreateAllowed` still takes its synthesised
        // `allowRuntimeCreate: true` fall-through — the authorization verdict is
        // byte-identical to before.
        // ───────────────────────────────────────────────────────────────

        it('accepts a spec-valid `webhook` item (write door unchanged by the schema binding)', async () => {
            mockEngine.findOne.mockResolvedValue(null);

            const result = await scoped.saveMetaItem({ packageId: PKG,
                type: 'webhook',
                name: 'my_webhook',
                item: {
                    name: 'my_webhook',
                    object: 'case',
                    triggers: ['create'],
                    url: 'https://e.example/x',
                },
            });

            expect(result.success).toBe(true);
        });

        it('refuses a spec-INVALID `webhook` item with 422 instead of storing it unvalidated', async () => {
            mockEngine.findOne.mockResolvedValue(null);

            // The exact body the "plugin-registered types" case above used to
            // save with `success: true`: `events` is an ALIAS of `triggers`
            // (so the strict surface names the real key), and `'x.created'` is
            // not a `WebhookTriggerType`. Stored verbatim, this webhook
            // subscribed to nothing.
            await expect(
                scoped.saveMetaItem({
                    type: 'webhook',
                    name: 'my_webhook',
                    item: { name: 'my_webhook', url: 'https://e.example/x', events: ['x.created'] },
                }),
            ).rejects.toMatchObject({
                code: 'INVALID_METADATA',
                status: 422,
            });
        });

        it('accepts a spec-valid `connector` item (write door unchanged by the schema binding)', async () => {
            mockEngine.findOne.mockResolvedValue(null);

            const result = await scoped.saveMetaItem({ packageId: PKG,
                type: 'connector',
                name: 'my_connector',
                item: { name: 'my_connector', label: 'My Connector', type: 'api' },
            });

            expect(result.success).toBe(true);
        });

        it('refuses a `connector` that breaks an ADR-0097 authoring rule with 422', async () => {
            mockEngine.findOne.mockResolvedValue(null);

            // Bound to `DeclarativeConnectorEntrySchema` — the same schema
            // `stack.zod.ts` validates `connectors:` with — so the ADR-0097 §3
            // rule that a provider-bound instance may not inline credentials
            // holds at BOTH authoring doors, not just the stack one.
            await expect(
                scoped.saveMetaItem({
                    type: 'connector',
                    name: 'my_connector',
                    item: {
                        name: 'my_connector',
                        label: 'My Connector',
                        type: 'api',
                        provider: 'github',
                        authentication: { type: 'basic', username: 'u', password: 'p' },
                    },
                }),
            ).rejects.toMatchObject({
                code: 'INVALID_METADATA',
                status: 422,
            });
        });

        // [ADR-0131 D6] `sharing_rule` is code-only (regime C): an organization
        // authors its rules through the sharing door, so this door refuses a
        // spec-valid body outright. The schema binding #6245 added still judges
        // the body, behind the operator hatch.
        it('refuses a spec-valid `sharing_rule` item with 403 NOT_CREATABLE (code-only, regime C)', async () => {
            mockEngine.findOne.mockResolvedValue(null);

            await expect(
                scoped.saveMetaItem({
                    type: 'sharing_rule',
                    name: 'sales_records',
                    item: {
                        name: 'sales_records',
                        type: 'criteria',
                        object: 'case',
                        condition: "record.department == 'Sales'",
                        sharedWith: { type: 'team', value: 'sales' },
                    },
                }),
            ).rejects.toMatchObject({
                code: 'NOT_CREATABLE',
                status: 403,
            });
        });

        it('behind OS_METADATA_WRITABLE=sharing_rule, refuses a spec-INVALID item with 422 instead of storing it unvalidated', async () => {
            mockEngine.findOne.mockResolvedValue(null);
            process.env.OS_METADATA_WRITABLE = 'sharing_rule';
            ObjectStackProtocolImplementation.resetEnvWritableCache();
            resetEnvWritableMetadataTypes();
            try {
                // No `condition` and no `object`: a criteria rule that names
                // neither what it shares nor which records. Stored unvalidated this
                // is the #3896 shape — a rule that binds to nothing, or worse
                // compiles to the empty filter.
                await expect(
                    scoped.saveMetaItem({
                        type: 'sharing_rule',
                        name: 'sales_records',
                        item: {
                            name: 'sales_records',
                            type: 'criteria',
                            sharedWith: { type: 'team', value: 'sales' },
                        },
                    }),
                ).rejects.toMatchObject({
                    code: 'INVALID_METADATA',
                    status: 422,
                });
            } finally {
                delete process.env.OS_METADATA_WRITABLE;
                ObjectStackProtocolImplementation.resetEnvWritableCache();
                resetEnvWritableMetadataTypes();
            }
        });

        // ───────────────────────────────────────────────────────────────
        // [commit 2306a765c] `theme` / `analytics_cube` — the two doors #6245 left
        // open, closed the same way and pinned the same way: the write door
        // is UNCHANGED (no-static-entry authorization fall-through, verdict
        // byte-identical), the shape check is new. Both halves per type, so a
        // change that quietly CLOSED the door fails the "accepts" half.
        // ───────────────────────────────────────────────────────────────

        // [commit 35ad101bc] `theme` left this pair: the carrier retired out of the
        // spelling contract, so BOTH halves now earn the #8421 unrecognised
        // refusal before any schema is consulted — pinned once below. The
        // still-bound `webhook` door keeps the two-halves pin alive for the
        // #6245 class.
        it('accepts a spec-valid `webhook` item (write door unchanged by the schema binding)', async () => {
            mockEngine.findOne.mockResolvedValue(null);

            const result = await scoped.saveMetaItem({ packageId: PKG,
                type: 'webhook',
                name: 'my_hook',
                item: {
                    name: 'my_hook',
                    label: 'My Hook',
                    object: 'task',
                    triggers: ['create'],
                    url: 'https://example.com/hook',
                },
            });

            expect(result.success).toBe(true);
        });

        it('refuses a spec-INVALID `webhook` item with 422 instead of storing it unvalidated', async () => {
            mockEngine.findOne.mockResolvedValue(null);

            // Required keys missing (`object`, `triggers`, `url`): stored
            // verbatim this is the webhook that never fires, with nothing at
            // the write point to say so.
            await expect(
                scoped.saveMetaItem({
                    type: 'webhook',
                    name: 'my_hook',
                    item: { name: 'my_hook', label: 'Test' },
                }),
            ).rejects.toMatchObject({
                code: 'INVALID_METADATA',
                status: 422,
            });
        });

        it('[#10485] refuses `theme` outright — the retired kind is no longer addressable', async () => {
            mockEngine.findOne.mockResolvedValue(null);

            await expect(
                scoped.saveMetaItem({
                    type: 'theme',
                    name: 'my_theme',
                    item: { name: 'my_theme', label: 'My Theme', colors: { primary: '#3b82f6' } },
                }),
            ).rejects.toMatchObject({
                code: 'INVALID_REQUEST',
                status: 400,
            });
        });

        it('accepts a spec-valid `analytics_cube` item (write door unchanged by the schema binding)', async () => {
            mockEngine.findOne.mockResolvedValue(null);

            const result = await scoped.saveMetaItem({ packageId: PKG,
                type: 'analytics_cube',
                name: 'orders',
                item: {
                    name: 'orders',
                    sql: 'orders',
                    measures: { count: { label: 'Count', type: 'count', sql: '*' } },
                    dimensions: { stage: { label: 'Stage', type: 'string', sql: 'stage' } },
                },
            });

            expect(result.success).toBe(true);
        });

        it('refuses a spec-INVALID `analytics_cube` item with 422 instead of storing it unvalidated', async () => {
            mockEngine.findOne.mockResolvedValue(null);

            // `table` is an ALIAS of `sql`, and the required `measures` /
            // `dimensions` records are missing — the same body `defineStack({
            // analyticsCubes })` strictly refuses. Stored verbatim, this cube
            // registers as a semantic layer with no semantics.
            await expect(
                scoped.saveMetaItem({
                    type: 'analytics_cube',
                    name: 'orders',
                    item: { name: 'orders', table: 'orders' },
                }),
            ).rejects.toMatchObject({
                code: 'INVALID_METADATA',
                status: 422,
            });
        });

        // ───────────────────────────────────────────────────────────────
        // [#5488, overturning #5271's pins] `api` — the write door is now
        // CLOSED, and it closes in front of the shape check.
        //
        // #5271 pinned this pair as "the write door is UNCHANGED, the shape
        // check is new": a spec-valid `api` saved with 200, a spec-invalid one
        // 422'd. Both assertions are inverted here, deliberately — maintainer
        // ruling 2026-08-07T16:59Z, implemented in #5488. A runtime-created
        // endpoint was never served (`matchEndpoint` reads the manager's
        // registry + filesystem/memory loaders; a runtime write lands in
        // `sys_metadata`, in neither), so ADR-0049 required enforce-or-remove
        // and the ruling chose remove: `allowRuntimeCreate: false`.
        //
        // ⚠️ ORDER MATTERS, and it is why the 422 case inverts too: the #5086
        // inlet consults the registry BEFORE any body validation, so a
        // spec-invalid `api` body no longer reaches `INVALID_METADATA` — it is
        // refused as `NOT_CREATABLE` first. Pinning both bodies at the same
        // verdict is what proves the gate is the TYPE gate and not the shape
        // gate wearing a new code.
        // ───────────────────────────────────────────────────────────────

        it('refuses a spec-VALID `api` item — the type is code-only since #5488', async () => {
            mockEngine.findOne.mockResolvedValue(null);

            await expect(
                scoped.saveMetaItem({
                    type: 'api',
                    name: 'my_api',
                    item: {
                        name: 'my_api',
                        path: '/api/v1/apps/alpha/tasks',
                        method: 'GET',
                        type: 'object_operation',
                        target: 'alpha_task',
                        objectParams: { object: 'alpha_task', operation: 'find' },
                    },
                }),
            ).rejects.toMatchObject({
                code: 'NOT_CREATABLE',
                status: 403,
            });
        });

        it('refuses a spec-INVALID `api` item with the SAME 403 — the type gate runs first', async () => {
            mockEngine.findOne.mockResolvedValue(null);

            // The body #5271 pinned at 422. It never reaches the schema now.
            await expect(
                // [#6190] Env-wide: `api` is `allowEnvironmentOverlay: false`, so an
                // org-scoped write is refused BEFORE the schema is consulted and
                // this case would have measured that refusal instead of the 422.
                scoped.saveMetaItem({
                    type: 'api',
                    name: 'my_api',
                    item: { name: 'my_api', path: '/x', method: 'GET' },
                }),
            ).rejects.toMatchObject({
                code: 'NOT_CREATABLE',
                status: 403,
            });
        });

        it('artifact-backed view (allowEnvironmentOverlay:true) still overlays cleanly', async () => {
            // Regression: types that DO allow overlays must keep working
            // even when the item is artifact-backed.
            // [#7741] the inline arm requires the object binding pair.
            const viewBase = { name: 'case_grid', type: 'grid' as const, object: 'case', viewKind: 'list' as const, columns: [{ field: 'name' }] };
            registry.registerItem('view', viewBase, 'name' as any, 'crm-plugin');
            mockEngine.findOne.mockResolvedValue(null);

            const result = await scoped.saveMetaItem({
                type: 'view',
                name: 'case_grid',
                item: { ...viewBase, columns: [{ field: 'name' }, { field: 'status' }] },
            });
            expect(result.success).toBe(true);
        });

        // ───────────────────────────────────────────────────────────────
        // Read-path semantics for runtime-create types
        //
        // hook/trigger/validation declare supportsOverlay:false but
        // allowRuntimeCreate:true. The read path must still surface
        // sys_metadata rows for these types — otherwise the user could
        // write a hook (PUT 200) but never read it back. These tests
        // pin down the empirical behavior so future refactors of the
        // read path do not silently regress it.
        // ───────────────────────────────────────────────────────────────

        it('getMetaItem returns sys_metadata row for runtime-create types (hook)', async () => {
            const userHook = {
                name: 'my_runtime_hook',
                object: 'case',
                events: ['beforeUpdate'],
                handler: 'my_runtime_hook',
                body: { language: 'js', source: '// noop', capabilities: [] },
            };
            mockEngine.findOne.mockResolvedValue({
                type: 'hook',
                name: 'my_runtime_hook',
                state: 'active',
                metadata: JSON.stringify(userHook),
            });
            // [#24371] The item's active rows are one `find` (both spellings).
            mockEngine.find.mockResolvedValue([{
                type: 'hook',
                name: 'my_runtime_hook',
                state: 'active',
                metadata: JSON.stringify(userHook),
            }]);

            const result = await scoped.getMetaItem({ type: 'hook', name: 'my_runtime_hook' });

            expect(result.item).toMatchObject(userHook);
            // The first call must query sys_metadata — proves the read
            // path consults the DB regardless of supportsOverlay:false.
            expect(mockEngine.find).toHaveBeenCalledWith(
                'sys_metadata',
                expect.objectContaining({
                    where: expect.objectContaining({ type: { $in: ['hook', 'hooks'] }, name: 'my_runtime_hook', state: 'active' }),
                }),
            );
        });

        it('getMetaItems unions artifact + DB-only items for runtime-create types', async () => {
            // Simulate: artifact ships one hook, user authored another.
            const artifactHook = {
                name: 'shipped_hook',
                object: 'case',
                events: ['beforeUpdate'],
                handler: 'shipped_hook',
                body: { language: 'js', source: '// shipped', capabilities: [] },
            };
            registry.registerItem('hook', artifactHook, 'name' as any, 'crm-plugin');

            // Engine.find returns the user-authored row from sys_metadata.
            mockEngine.find = vi.fn().mockResolvedValue([
                {
                    type: 'hook',
                    name: 'my_runtime_hook',
                    state: 'active',
                    metadata: JSON.stringify({
                        name: 'my_runtime_hook',
                        object: 'case',
                        events: ['beforeInsert'],
                        handler: 'my_runtime_hook',
                        body: { language: 'js', source: '// user', capabilities: [] },
                    }),
                },
            ]);

            const result = await scoped.getMetaItems({ type: 'hook' });

            const names = (result.items ?? []).map((i: any) => i.name).sort();
            expect(names).toContain('my_runtime_hook');
            expect(names).toContain('shipped_hook');
        });

        // ───────────────────────────────────────────────────────────────
        // Object provenance edge case
        //
        // `loadMetaFromDb` registers DB-rehydrated objects with a
        // synthetic packageId of `'sys_metadata'`. Without the sentinel
        // filter in `isArtifactBacked`, a DB-only object would be
        // misclassified as artifact-backed. Object is allowEnvironmentOverlay:true
        // so the gate still passes either way, but this test pins down
        // the classification so future refactors do not regress the
        // semantic distinction (which matters for any future type that
        // shares the same loadMetaFromDb registration pattern).
        // ───────────────────────────────────────────────────────────────

        it('does not classify DB-only objects as artifact-backed (sys_metadata sentinel)', async () => {
            // Mirror what loadMetaFromDb does for an object with no real
            // artifact origin.
            registry.registerObject(
                {
                    name: 'crm_quote',
                    label: 'Quote',
                    fields: { name: { type: 'text' as const } },
                } as any,
                'sys_metadata',
            );
            mockEngine.findOne.mockResolvedValue(null);
            answerLooseRow(mockEngine, 'object', 'crm_quote', { name: 'crm_quote', label: 'Quote', sharingModel: 'private', fields: { name: { type: 'text' } } });

            const result = await scoped.saveMetaItem({
                type: 'object',
                name: 'crm_quote',
                item: {
                    name: 'crm_quote',
                    label: 'Quote',
                    // [#8310] The runtime object door requires an authored OWD.
                    sharingModel: 'private',
                    fields: { name: { type: 'text' }, amount: { type: 'number' } },
                } as any,
            });
            // The relaxed save path must succeed — proving the sentinel
            // is not treated as a real artifact origin.
            expect(result.success).toBe(true);
        });
    });
});
