// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#7019] The dispatcher's `/meta` PUT demands the `manage_metadata` authoring
 * capability (ADR-0066 D1) — the SECOND TRANSPORT for the operation #6603
 * gated on the REST side.
 *
 * ## Why a second file for "the same" gate
 *
 * #6603 gated `PUT /api/v1/meta/:type/:name` in `packages/rest`. This is a
 * different door into the same `protocol.saveMetaItem`: the runtime
 * dispatcher's own `/meta` branch, which serves the cloud runtime. Until this
 * gate, closing the REST one moved the hole rather than shutting it — a caller
 * refused there was accepted here, for every metadata type.
 *
 * ## The two independent reasons, both pinned below
 *
 *  1. **The ADR-0106 read/write asymmetry.** This dispatcher masks object
 *     schemas on the way OUT (`resolveObjectSchemaMaskPosture` /
 *     `applyObjectSchemaMask` in `meta.ts`) — a caller is served a schema with
 *     the fields they may not read removed WHOLE. Sending that document back
 *     used to persist it verbatim, deleting exactly the fields the caller was
 *     never allowed to see, with nothing in the exchange saying so.
 *  2. **The older, mask-independent hole:** any authenticated session could
 *     clobber any metadata item through this transport.
 *
 * ## What the refusal cases assert
 *
 * `status` AND `code` (the ADR-0112 envelope), plus — the point — that
 * `saveMetaItem` was **never entered**. A gate that refuses *after* the write
 * has landed would still be the bug and would still pass a status-only
 * assertion, so the spy is the load-bearing assertion here, not decoration.
 *
 * Note the code differs from the REST twin's `FORBIDDEN` on purpose: this
 * transport builds its body through `deps.error(msg, 403)`, whose code is
 * derived from the status by `standardErrorCodeForHttpStatus` — the same
 * `PERMISSION_DENIED` the `_migrate-stored` gate next door in `meta.ts`
 * answers. Copying that file's own precedent is deliberate; unifying the two
 * spellings would be a contract change, and is not this card's business.
 */

import { describe, it, expect, vi } from 'vitest';
import { ObjectKernel, ServiceLifecycle } from '@objectstack/core';
import { HttpDispatcher } from '../http-dispatcher.js';
// [ADR-0161 K8, note on item 12] The platform's service, read as not enabled, for the save's held refusal.
import { KnowledgeService } from '@objectstack/service-knowledge';

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';

/** An object schema carrying a field a restricted caller would never be served. */
const STORED_SCHEMA = {
    name: 'account',
    label: 'Account',
    fields: {
        id: { type: 'text' },
        name: { type: 'text' },
        salary_grade: { type: 'text' },
    },
};

const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/**
 * A dispatcher over a protocol backed by a REAL in-memory store, so a refused
 * write can be checked against the STORE rather than only against the answer.
 */
function boot() {
    const stored: Record<string, any> = { account: copy(STORED_SCHEMA) };

    const saveMetaItem = vi.fn(async ({ name, item }: any) => {
        stored[name] = copy(item);
        return { success: true, name };
    });

    const protocol = { saveMetaItem };
    const kernel = {
        context: { getService: (n: string) => (n === 'protocol' ? protocol : null) },
    } as any;

    return {
        dispatcher: new HttpDispatcher(kernel),
        saveMetaItem,
        /** Field names currently in the STORE — not in any response. */
        storedFields: () => Object.keys(stored.account.fields ?? {}).sort(),
        storedLabel: () => stored.account.label,
    };
}

const ctx = (executionContext: any): any => ({
    request: {}, environmentId: 'platform', executionContext,
});

const ALL_FIELDS = ['id', 'name', 'salary_grade'];

describe('#7019 — dispatcher PUT /meta/:type/:name: the capability gate', () => {
    it('refuses a caller holding no capabilities, and NOTHING is written', async () => {
        const stack = boot();

        const res = await stack.dispatcher.handleMetadata(
            '/object/account',
            ctx({ userId: 'u_portal', systemPermissions: [] }),
            'PUT',
            { name: 'account', label: 'clobbered', fields: { id: { type: 'text' } } },
        );

        // The envelope, not just "it failed" — ADR-0112 wants both halves.
        expect(res.response?.status).toBe(403);
        expect(res.response?.body?.error?.code).toBe('PERMISSION_DENIED');

        // THE POINT: the write never happened. A 403 issued after the store was
        // already overwritten would satisfy the two assertions above.
        expect(stack.saveMetaItem).not.toHaveBeenCalled();
        expect(stack.storedFields()).toEqual(ALL_FIELDS);
        expect(stack.storedLabel()).toBe('Account');
    });

    it('[#12195] refuses the ENCODED spelling too — one name, one gate', async () => {
        // This drove `/lead/views/all_leads`, the compound arity that folded
        // the trailing segments into `views/all_leads`. That arity is retired
        // (stage 3, commit 7986d973f); the same name is addressed percent-encoded, which
        // keeps the path at two segments and reaches the same `saveMetaItem`.
        //
        // The point of the case is unchanged: ONE gate covers every name shape.
        // A gate that only covered names without a slash would be no gate at
        // all for a pre-grammar residue row.
        const stack = boot();

        const res = await stack.dispatcher.handleMetadata(
            '/lead/views%2Fall_leads',
            ctx({ userId: 'u_portal', systemPermissions: [] }),
            'PUT',
            { density: 'compact' },
        );

        expect(res.response?.status).toBe(403);
        expect(res.response?.body?.error?.code).toBe('PERMISSION_DENIED');
        expect(stack.saveMetaItem).not.toHaveBeenCalled();
    });

    it('fires BEFORE the protocol is resolved, so 403-vs-501 leaks no kernel capability', async () => {
        // A kernel with NO protocol service at all: an authorized caller would
        // get the 501 "Save not supported" fallback here. An unauthorized one
        // must not be able to tell the two kernels apart.
        const kernel = { context: { getService: () => null } } as any;

        const res = await new HttpDispatcher(kernel).handleMetadata(
            '/object/account',
            ctx({ userId: 'u_portal', systemPermissions: [] }),
            'PUT',
            { label: 'x' },
        );

        expect(res.response?.status).toBe(403);
        expect(res.response?.body?.error?.code).toBe('PERMISSION_DENIED');
    });

    it('holding an unrelated capability is not enough', async () => {
        const stack = boot();

        const res = await stack.dispatcher.handleMetadata(
            '/object/account',
            ctx({ userId: 'u_admin', systemPermissions: ['setup.access', 'studio.access'] }),
            'PUT',
            { label: 'x' },
        );

        expect(res.response?.status).toBe(403);
        expect(stack.saveMetaItem).not.toHaveBeenCalled();
    });

    it('allows a caller holding `manage_metadata`', async () => {
        const stack = boot();

        const res = await stack.dispatcher.handleMetadata(
            '/object/account',
            ctx({ userId: 'u_author', systemPermissions: ['manage_metadata'] }),
            'PUT',
            { name: 'account', label: 'Account (renamed)', fields: copy(STORED_SCHEMA.fields) },
        );

        expect(res.response?.status).toBe(200);
        expect(stack.saveMetaItem).toHaveBeenCalledTimes(1);
        expect(stack.storedLabel()).toBe('Account (renamed)');
    });

    it('engine self-invocation (`isSystem`) bypasses, matching every other capability gate', async () => {
        const stack = boot();

        const res = await stack.dispatcher.handleMetadata(
            '/object/account',
            ctx({ isSystem: true }),
            'PUT',
            { name: 'account', label: 'Account', fields: copy(STORED_SCHEMA.fields) },
        );

        expect(res.response?.status).toBe(200);
        expect(stack.saveMetaItem).toHaveBeenCalledTimes(1);
    });

    it('an anonymous caller never reaches this gate — 401 from the domain gate', async () => {
        // The anonymous-deny gate (#3963) runs first, so this gate is the second
        // layer rather than the only one.
        const stack = boot();

        const res = await stack.dispatcher.handleMetadata('/object/account', ctx({}), 'PUT', { label: 'x' });

        expect(res.response?.status).toBe(401);
        expect(stack.saveMetaItem).not.toHaveBeenCalled();
    });

    it('the MetadataService fallback is gated too — the refusal precedes both writers', async () => {
        // When the protocol has no `saveMetaItem` the handler falls back to
        // `metadata.saveItem`. That is a second writer behind the same door, so
        // the gate must sit in front of the branch, not inside one arm of it.
        const saveItem = vi.fn().mockResolvedValue({ success: true });
        const kernel = {
            context: {
                getService: (n: string) => (n === 'metadata' ? { saveItem } : n === 'protocol' ? {} : null),
            },
        } as any;

        const res = await new HttpDispatcher(kernel).handleMetadata(
            '/object/account',
            ctx({ userId: 'u_portal', systemPermissions: [] }),
            'PUT',
            { label: 'x' },
        );

        expect(res.response?.status).toBe(403);
        expect(saveItem).not.toHaveBeenCalled();
    });

    it('holding the retired `manage_org_presentation` alone is not enough for an OBJECT save', async () => {
        // [ADR-0131 D6] The capability retired with the per-organization
        // overlay axis, so this caller is exactly as refused as a
        // capability-less one — full matrix in the ADR-0131 D6 describe below.
        const stack = boot();

        const res = await stack.dispatcher.handleMetadata(
            '/object/account',
            ctx({ userId: 'u_orgadmin', systemPermissions: ['manage_org_presentation'] }),
            'PUT',
            { label: 'clobbered' },
        );

        expect(res.response?.status).toBe(403);
        expect(res.response?.body?.error?.code).toBe('PERMISSION_DENIED');
        expect(stack.saveMetaItem).not.toHaveBeenCalled();
        expect(stack.storedLabel()).toBe('Account');
    });

    it('leaves the READ path alone — a capability-less caller can still GET', async () => {
        // This card gates WRITES. The read side has its own posture (ADR-0106
        // masking); turning this into a blanket `/meta` gate would be a
        // different, unruled change.
        const getMetaItem = vi.fn().mockResolvedValue({ type: 'object', name: 'account', item: copy(STORED_SCHEMA) });
        const kernel = {
            context: { getService: (n: string) => (n === 'protocol' ? { getMetaItem } : null) },
        } as any;

        const res = await new HttpDispatcher(kernel).handleMetadata(
            '/object/account',
            ctx({ userId: 'u_portal', systemPermissions: [] }),
            'GET',
        );

        expect(res.response?.status).not.toBe(403);
    });
});

/**
 * [#12702 · ADR-0131 D6] The organization-admin authoring door is CLOSED on
 * THIS transport too. The per-organization overlay axis is retired: the
 * dispatcher threads no organization into a metadata write, so
 * `manage_org_presentation` — which admitted only an org-scoped write of an
 * org-overridable type — retired with it. Its holder is refused like any
 * caller without `manage_metadata`; a `manage_metadata` caller's write carries
 * no organization whatever its active one.
 */
/**
 * [ADR-0161 K4, guard two] The dispatcher's twin of the REST pins: the save
 * asks the environment's knowledge service whether the AUTHOR may search what
 * the source would index (`authoredKnowledgeSourceRefusal`).
 */
describe('ADR-0161 K4 — dispatcher PUT asks the knowledge service to admit the source for its author', () => {
    const SOURCE = { name: 'faq', label: 'FAQ', adapter: 'memory', source: { kind: 'object', object: 'article', content: ['body', 'salary'] } };
    const AUTHOR = { userId: 'u_admin', systemPermissions: ['manage_metadata', 'manage_knowledge_sources'] };
    const REFUSAL = {
        admitted: false, status: 403, code: 'PERMISSION_DENIED',
        message: "The knowledge source 'faq' was not saved: you may not query field 'salary' of object 'article'.",
    };

    function bootWith(admit?: (item: unknown, ctx: unknown) => unknown) {
        const saveMetaItem = vi.fn(async ({ name }: any) => ({ success: true, name }));
        const admitAuthoredSource = vi.fn(async (item: unknown, ctx: unknown) => admit!(item, ctx));
        const services: Record<string, unknown> = { protocol: { saveMetaItem }, ...(admit ? { knowledge: { admitAuthoredSource } } : {}) };
        const kernel = { context: { getService: (n: string) => services[n] ?? null } } as any;
        return { dispatcher: new HttpDispatcher(kernel), saveMetaItem, admitAuthoredSource };
    }
    const put = (stack: ReturnType<typeof bootWith>, executionContext: any, path = '/knowledge_source/faq', body: unknown = copy(SOURCE)) =>
        stack.dispatcher.handleMetadata(path, ctx(executionContext), 'PUT', body);

    it('a source its author may not search is refused 403 PERMISSION_DENIED with the gate\'s sentence, and nothing is saved', async () => {
        const stack = bootWith(() => REFUSAL);
        const res = await put(stack, AUTHOR);
        expect(res.response?.status).toBe(403);
        expect(res.response?.body?.error?.code).toBe('PERMISSION_DENIED');
        expect(res.response?.body?.error?.message).toBe(REFUSAL.message);
        expect(stack.saveMetaItem).not.toHaveBeenCalled();
        expect(stack.admitAuthoredSource).toHaveBeenCalledWith(SOURCE, AUTHOR);
    });

    it('fails closed: a verdict that throws is 503 SERVICE_UNAVAILABLE, and nothing is saved', async () => {
        const stack = bootWith(() => { throw new Error('registry unavailable'); });
        const res = await put(stack, AUTHOR);
        expect(res.response?.status).toBe(503);
        expect(res.response?.body?.error?.code).toBe('SERVICE_UNAVAILABLE');
        expect(stack.saveMetaItem).not.toHaveBeenCalled();
    });

    /**
     * A real kernel, so the two classes are the plugin loader's own: a name
     * nothing registered rejects with the registry's branded miss, and a
     * registered factory that throws rejects unbranded.
     */
    function bootOnKernel(wiring: 'never-registered' | 'throwing-factory') {
        const saveMetaItem = vi.fn(async ({ name }: any) => ({ success: true, name }));
        const kernel = new ObjectKernel({ gracefulShutdown: false, skipSystemValidation: true });
        kernel.registerService('protocol', { saveMetaItem });
        if (wiring === 'throwing-factory') {
            kernel.registerServiceFactory('knowledge', () => {
                throw new Error('knowledge factory: datasource unreachable');
            });
        }
        return { dispatcher: new HttpDispatcher(kernel as any), saveMetaItem };
    }

    it('fails closed: a knowledge service that is registered and cannot be resolved is 503 SERVICE_UNAVAILABLE, and nothing is saved', async () => {
        const stack = bootOnKernel('throwing-factory');
        const res = await stack.dispatcher.handleMetadata('/knowledge_source/faq', ctx(AUTHOR), 'PUT', copy(SOURCE));
        expect(res.response?.status).toBe(503);
        expect(res.response?.body?.error?.code).toBe('SERVICE_UNAVAILABLE');
        expect(res.response?.body?.error?.message).toContain('the knowledge service could not be resolved');
        expect(stack.saveMetaItem).not.toHaveBeenCalled();
    });

    /**
     * Ruled D: on a deployment that registers no knowledge service, nothing
     * loads, indexes or searches a source, and nothing mounts the service while
     * the server runs. So an author's save is refused at the door, naming the
     * reason and the remedy, instead of being kept and never served.
     */
    it('on the same kernel with no knowledge service registered, an author\'s save is refused 503 SERVICE_UNAVAILABLE with the remedy, and nothing is saved', async () => {
        const stack = bootOnKernel('never-registered');
        const res = await stack.dispatcher.handleMetadata('/knowledge_source/faq', ctx(AUTHOR), 'PUT', copy(SOURCE));
        expect(res.response?.status).toBe(503);
        expect(res.response?.body?.error?.code).toBe('SERVICE_UNAVAILABLE');
        expect(res.response?.body?.error?.message).toMatch(/^The knowledge source 'faq' was not saved: this deployment runs no knowledge service/);
        expect(res.response?.body?.error?.message).toMatch(/requires: \['knowledge'\].*restart the server.*then save the source again/);
        expect(stack.saveMetaItem).not.toHaveBeenCalled();

        // The double whose registry answers nothing for the name: the same refusal.
        const none = bootWith();
        expect((await put(none, AUTHOR)).response?.status).toBe(503);
        expect(none.saveMetaItem).not.toHaveBeenCalled();
    });

    /**
     * [ADR-0161 K8, the dated note on item 12: ◆ an author's save, point 4] The
     * platform's service, read as not enabled at this boot, answers the save's
     * verdict itself: refused 503, naming the half that is missing, and nothing
     * is saved. Here the deployment's store is the missing half.
     */
    it('a knowledge service held because the deployment\'s store is not mounted: refused 503 naming the store and its remedy, and nothing is saved', async () => {
        const saveMetaItem = vi.fn(async ({ name }: any) => ({ success: true, name }));
        const knowledge = new KnowledgeService({ enabledByConfiguration: true, deploymentAdapter: 'turso' });
        knowledge.settleEnablement({ store: 'turso' });
        const kernel = new ObjectKernel({ gracefulShutdown: false, skipSystemValidation: true });
        kernel.registerService('protocol', { saveMetaItem });
        kernel.registerService('knowledge', knowledge);
        const res = await new HttpDispatcher(kernel as any).handleMetadata('/knowledge_source/faq', ctx(AUTHOR), 'PUT', copy(SOURCE));
        expect(res.response?.status).toBe(503);
        expect(res.response?.body?.error?.code).toBe('SERVICE_UNAVAILABLE');
        const message: string = res.response?.body?.error?.message;
        expect(message).toMatch(/^The knowledge source "faq" was not saved: the knowledge service is not enabled on this deployment: /);
        expect(message).toContain("the deployment's knowledge store 'turso' is not mounted, for the reason the boot's log names");
        expect(message).toContain("To have it served, mount the deployment's knowledge store, restart, then save the source. Nothing was written.");
        expect(message).not.toContain('embedder');
        expect(saveMetaItem).not.toHaveBeenCalled();
    });

    it('CONTROL: an admitted source is saved; a registered knowledge service that is not the platform\'s (no admitAuthoredSource) lets the save go on', async () => {
        const admitted = bootWith(() => ({ admitted: true }));
        expect((await put(admitted, AUTHOR)).response?.status).toBe(200);
        expect(admitted.saveMetaItem).toHaveBeenCalledTimes(1);

        const saveMetaItem = vi.fn(async ({ name }: any) => ({ success: true, name }));
        const services: Record<string, unknown> = { protocol: { saveMetaItem }, knowledge: { search: async () => [] } };
        const hostMounted = new HttpDispatcher({ context: { getService: (n: string) => services[n] ?? null } } as any);
        expect((await hostMounted.handleMetadata('/knowledge_source/faq', ctx(AUTHOR), 'PUT', copy(SOURCE))).response?.status).toBe(200);
        expect(saveMetaItem).toHaveBeenCalledTimes(1);
    });

    /**
     * A host that registers `knowledge` per environment, as a scoped factory
     * serving no instance for this request's environment: the deployment does
     * run a knowledge service, so the author is not told it runs none, nor
     * sent to the stack's `requires`. The platform's `KnowledgeServicePlugin`
     * registers a plain instance, so the platform's own path is the control.
     */
    describe('a knowledge service registered with no instance in the request\'s environment', () => {
        function bootScoped(served: string) {
            const saveMetaItem = vi.fn(async ({ name }: any) => ({ success: true, name }));
            const admitAuthoredSource = vi.fn(async () => ({ admitted: true }));
            const kernel = new ObjectKernel({ gracefulShutdown: false, skipSystemValidation: true });
            kernel.registerService('protocol', { saveMetaItem });
            kernel.registerServiceFactory(
                'knowledge',
                (_ctx: unknown, scopeId?: string) => (scopeId === served ? { admitAuthoredSource } : undefined),
                ServiceLifecycle.SCOPED,
            );
            return { dispatcher: new HttpDispatcher(kernel as any), saveMetaItem, admitAuthoredSource };
        }

        it('is refused 503 SERVICE_UNAVAILABLE with its own sentence naming the environment, and nothing is saved', async () => {
            const stack = bootScoped('northwind');
            const res = await stack.dispatcher.handleMetadata('/knowledge_source/faq', ctx(AUTHOR), 'PUT', copy(SOURCE));
            expect(res.response?.status).toBe(503);
            expect(res.response?.body?.error?.code).toBe('SERVICE_UNAVAILABLE');
            expect(res.response?.body?.error?.message).toMatch(
                /^The knowledge source 'faq' was not saved: the knowledge service registered on this deployment serves no instance for environment 'platform'/,
            );
            expect(res.response?.body?.error?.message).not.toContain('runs no knowledge service');
            expect(stack.saveMetaItem).not.toHaveBeenCalled();
        });

        it('CONTROL: the same factory serving this environment admits the save; the platform\'s plain instance is unchanged', async () => {
            const served = bootScoped('platform');
            expect((await served.dispatcher.handleMetadata('/knowledge_source/faq', ctx(AUTHOR), 'PUT', copy(SOURCE))).response?.status).toBe(200);
            expect(served.admitAuthoredSource).toHaveBeenCalledTimes(1);
            expect(served.saveMetaItem).toHaveBeenCalledTimes(1);

            const saveMetaItem = vi.fn(async ({ name }: any) => ({ success: true, name }));
            const admitAuthoredSource = vi.fn(async () => ({ admitted: true }));
            const kernel = new ObjectKernel({ gracefulShutdown: false, skipSystemValidation: true });
            kernel.registerService('protocol', { saveMetaItem });
            kernel.registerService('knowledge', { admitAuthoredSource });
            const plain = new HttpDispatcher(kernel as any);
            expect((await plain.handleMetadata('/knowledge_source/faq', ctx(AUTHOR), 'PUT', copy(SOURCE))).response?.status).toBe(200);
            expect(admitAuthoredSource).toHaveBeenCalledTimes(1);
            expect(saveMetaItem).toHaveBeenCalledTimes(1);
        });
    });

    it('the gate is behind the capability gates, and is not asked for another type', async () => {
        // `manage_metadata` without `manage_knowledge_sources`, and the reverse.
        for (const systemPermissions of [['manage_metadata'], ['manage_knowledge_sources']]) {
            const uncapable = bootWith(() => REFUSAL);
            expect((await put(uncapable, { userId: 'u_half', systemPermissions })).response?.status).toBe(403);
            expect(uncapable.admitAuthoredSource).not.toHaveBeenCalled();
            expect(uncapable.saveMetaItem).not.toHaveBeenCalled();
        }

        const object = bootWith(() => REFUSAL);
        expect((await put(object, AUTHOR, '/object/account', { name: 'account', label: 'Account', fields: {} })).response?.status).toBe(200);
        expect(object.admitAuthoredSource).not.toHaveBeenCalled();
    });
});

describe('ADR-0131 D6 — dispatcher PUT: an organization admin\'s metadata write is refused; writes carry no organization', () => {
    /**
     * The `boot()` double above, plus an auth service whose session carries an
     * active organization — and [#20408] `caller()`, the execution context the
     * identity resolver builds from that session: its VETTED active
     * organization rides it as `tenantId` (no tenancy wall here, so the claim
     * is kept). That is the value the gate and the write threading share — the
     * one `RestServer`'s `PUT` door reads — never the session's claim as stored.
     */
    function bootOrg(activeOrganizationId?: string) {
        const saveMetaItem = vi.fn(async ({ type, name }: any) => ({ success: true, type, name }));
        const protocol = { saveMetaItem };
        const auth = activeOrganizationId === undefined ? null : {
            api: { getSession: async () => ({ session: { activeOrganizationId } }) },
        };
        const kernel = {
            context: {
                getService: (n: string) => (n === 'protocol' ? protocol : n === 'auth' ? auth : null),
            },
        } as any;
        const caller = (identity: Record<string, unknown>) =>
            ctx({ ...identity, ...(activeOrganizationId ? { tenantId: activeOrganizationId } : {}) });
        return { dispatcher: new HttpDispatcher(kernel), saveMetaItem, caller };
    }

    const HOLDER = { userId: 'u_orgadmin', systemPermissions: ['manage_org_presentation'] };

    it.each([
        ['view', '/view/org_grid'],
        ['email_templates', '/email_templates/welcome'],
        ['object', '/object/account'],
        ['flow', '/flow/order_followup'],
    ])('refuses an org-active `manage_org_presentation` holder a `%s` write — nothing is written', async (_t, path) => {
        const stack = bootOrg('org_a');

        const res = await stack.dispatcher.handleMetadata(
            path, stack.caller(HOLDER), 'PUT', { name: 'org_grid', label: 'x' },
        );

        expect(res.response?.status).toBe(403);
        expect(res.response?.body?.error?.code).toBe('PERMISSION_DENIED');
        expect(String(res.response?.body?.error?.message ?? ''))
            .toBe('Saving a metadata item requires the `manage_metadata` capability.');
        expect(stack.saveMetaItem).not.toHaveBeenCalled();
    });

    it('a `manage_metadata` caller WITH an active organization saves a view with no organization on the request', async () => {
        const stack = bootOrg('org_a');

        const res = await stack.dispatcher.handleMetadata(
            '/view/org_grid',
            stack.caller({ userId: 'u_author', systemPermissions: ['manage_metadata'] }),
            'PUT',
            { name: 'org_grid', label: 'Org Grid', organization_id: 'org_b', organizationId: 'org_b' },
        );

        expect(res.response?.status).toBe(200);
        expect(stack.saveMetaItem).toHaveBeenCalledTimes(1);
        expect(stack.saveMetaItem.mock.calls[0][0]).toMatchObject({ type: 'view', name: 'org_grid' });
        // Neither the session's organization nor a body-smuggled one reaches it.
        expect('organizationId' in stack.saveMetaItem.mock.calls[0][0]).toBe(false);
    });

    it('control: `manage_metadata` with no active organization still saves a view env-wide, as before', async () => {
        const stack = bootOrg(undefined);

        const res = await stack.dispatcher.handleMetadata(
            '/view/org_grid',
            stack.caller({ userId: 'u_author', systemPermissions: ['manage_metadata'] }),
            'PUT',
            { name: 'org_grid', label: 'Org Grid' },
        );

        expect(res.response?.status).toBe(200);
        expect(stack.saveMetaItem).toHaveBeenCalledTimes(1);
        expect(stack.saveMetaItem.mock.calls[0][0].organizationId).toBeUndefined();
    });
});
