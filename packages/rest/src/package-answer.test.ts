// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The rule these pins hold: an item inside a package answer is served as its
 * own type's door serves it to the same caller, a credential to nobody, and a
 * package is read by the callers `/packages` admits.
 */

// Pays the source's first dynamic load at collection, never inside a clocked case.
import '@objectstack/spec/ui';
import { describe, expect, it, vi } from 'vitest';
import {
    createMetaItemReadGate,
    createMetaListReadGate,
    createPackageAnswer,
    metaTypeReadRefusal,
    STORED_VERSION_DOOR_POLICY,
    type MetaItemReadGateSources,
} from './meta-item-read-gate.js';
import { manifestKeepingWithheld, packageAnswerOf } from './package-answer.js';
import { registerPackageRoutes } from './package-routes.js';

const BOOKS = [{ name: 'inside', _packageId: 'com.example.crm', audience: { systemPermission: 'crm.docs' }, groups: [{ key: 'g', include: '*' }] }];
const DOCS = [{ name: 'page', _packageId: 'com.example.crm' }];

const sources = (caller: Record<string, unknown> | undefined, reads: string[] = []): MetaItemReadGateSources => ({
    resolveCaller: async () => caller as never,
    resolveSecurityService: async () => undefined,
    listMetaItems: (type) => {
        reads.push(type);
        return Promise.resolve({ items: type === 'book' ? BOOKS : type === 'doc' ? DOCS : [] });
    },
    serviceProbe: () => async () => false,
    navPruneLogged: new Set(),
});
const holding = (...systemPermissions: string[]) => ({ userId: 'u1', systemPermissions });

const manifest = () => ({
    id: 'com.example.crm', name: 'CRM', version: '1.0.0', type: 'app',
    objects: [{ name: 'crm_lead', fields: {} }],
    datasources: [{ name: 'pg', driver: 'postgres', config: { host: 'h', password: 'S3' } }],
    webhooks: [{ name: 'w', url: 'https://x.test', secret: 'S3' }],
    skills: [{ name: 's', label: 'S', instructions: 'PROMPT' }],
    dashboards: [{ name: 'open' }, { name: 'closed', requiredPermissions: ['crm.board'] }],
    apps: [{ name: 'crm', navigation: [{ id: 'a', type: 'object' }, { id: 'b', type: 'object', requiredPermissions: ['crm.nav'] }] }],
    navigationContributions: [{ app: 'setup', items: [{ id: 'c' }, { id: 'd', requiredPermissions: ['crm.nav'] }] }],
    picklistExtensions: [{ extend: 'stage' }],
});
const record = () => ({ manifest: manifest(), status: 'installed', enabled: true, settings: { apiKey: 'S3' } });

const answer = (caller: Record<string, unknown> | undefined, body: unknown = record()) =>
    createPackageAnswer(sources(caller))(body) as Promise<any>;

describe('a package answer', () => {
    it.each([
        ['a Setup reader', holding('setup.access')],
        ['a Studio reader', holding('studio.access')],
        ['a full administrator', holding('setup.access', 'studio.access', 'manage_metadata', 'manage_platform_settings')],
        ['the system', { isSystem: true }],
        ['a caller nobody resolved', undefined],
    ])('carries no credential to %s', async (_who, caller) => {
        expect(JSON.stringify(await answer(caller))).not.toContain('S3');
    });

    it('leaves out a collection whose type the caller may not read, and serves it to one who may', async () => {
        expect((await answer(holding('studio.access'))).manifest).not.toHaveProperty('datasources');
        const served = await answer(holding('studio.access', 'manage_platform_settings'));
        expect(served.manifest.datasources).toEqual([{ name: 'pg', driver: 'postgres', config: { host: 'h' } }]);
    });

    it('serves a skill as the skill door serves it', async () => {
        expect((await answer(holding('setup.access'))).manifest.skills).toEqual([{ name: 's', label: 'S' }]);
        expect((await answer(holding('studio.access'))).manifest.skills).toEqual([{ name: 's', label: 'S', instructions: 'PROMPT' }]);
    });

    it('[#46075] serves an action, and an object\'s own actions, as their doors serve them: the handler source to authors', async () => {
        const script = (name: string) => ({ name, label: name, type: 'script', body: { language: 'js', source: 'return 1;', capabilities: [] } });
        const body = {
            id: 'com.example.crm', version: '1.0.0',
            objects: [{ name: 'crm_lead', fields: {}, actions: [script('rate'), { name: 'help', type: 'url', target: '/help' }] }],
            actions: [{ ...script('rate_now'), objectName: 'crm_lead' }],
        };
        const bare = { language: 'js', capabilities: [] };
        for (const form of ['package', 'export'] as const) {
            const read = (caller: Record<string, unknown> | undefined) => createPackageAnswer(sources(caller))(body, form) as Promise<any>;
            const reader = await read(holding('setup.access'));
            expect(reader.actions, form).toEqual([{ ...body.actions[0], body: bare }]);
            expect(reader.objects[0].actions, form).toEqual([{ ...body.objects[0].actions[0], body: bare }, body.objects[0].actions[1]]);
            // Kept, each in its place: an action served without its source is counted as in the file, in part.
            expect(reader.leftOut, form).toEqual(form === 'export' ? [
                { type: 'object', count: 1, names: ['crm_lead'], reason: 'served_in_part' },
                { type: 'action', count: 1, names: ['rate_now'], reason: 'served_in_part' },
            ] : undefined);
            for (const author of [holding('studio.access'), holding('setup.access', 'manage_metadata'), { isSystem: true }, undefined]) {
                expect(await read(author), form).toEqual(body);
            }
        }
    });

    it('serves a hook and a job as their doors serve them: the handler source to authors', async () => {
        const body = {
            id: 'com.example.crm', version: '1.0.0',
            hooks: [
                { name: 'guard', object: 'crm_lead', events: ['beforeUpdate'], body: { language: 'js', source: 'throw new Error("no");', capabilities: [] } },
                { name: 'stamp', object: 'crm_lead', events: ['beforeInsert'], body: { language: 'expression', source: 'record.score * 2' } },
                { name: 'named', object: 'crm_lead', events: ['afterInsert'], handler: 'registeredHandler' },
            ],
            jobs: [{ name: 'sweep', schedule: { type: 'cron', expression: '0 1 * * *' }, body: { language: 'js', source: 'return 1;', capabilities: ['log'] } }],
        };
        for (const form of ['package', 'export'] as const) {
            const read = (caller: Record<string, unknown> | undefined) => createPackageAnswer(sources(caller))(body, form) as Promise<any>;
            const reader = await read(holding('setup.access'));
            expect(reader.hooks, form).toEqual([
                { ...body.hooks[0], body: { language: 'js', capabilities: [] } },
                { ...body.hooks[1], body: { language: 'expression' } },
                body.hooks[2],
            ]);
            expect(reader.jobs, form).toEqual([{ ...body.jobs[0], body: { language: 'js', capabilities: ['log'] } }]);
            expect(JSON.stringify(reader), form).not.toContain('"source"');
            // Kept, each in its place. `named` has no source to withhold, so it is served whole and not named.
            expect(reader.leftOut, form).toEqual(form === 'export' ? [
                { type: 'hook', count: 2, names: ['guard', 'stamp'], reason: 'served_in_part' },
                { type: 'job', count: 1, names: ['sweep'], reason: 'served_in_part' },
            ] : undefined);
            for (const author of [holding('studio.access'), holding('setup.access', 'manage_metadata'), { isSystem: true }, undefined]) {
                expect(await read(author), form).toEqual(body);
            }
        }
    });

    it('leaves out a dashboard the caller may not open, and the navigation entries they may not', async () => {
        const { manifest: served } = await answer(holding('setup.access'));
        expect(served.dashboards).toEqual([{ name: 'open' }]);
        expect(served.apps[0].navigation.map((e: any) => e.id)).toEqual(['a']);
        expect(served.navigationContributions[0].items.map((e: any) => e.id)).toEqual(['c']);
        const holder = (await answer(holding('setup.access', 'crm.board', 'crm.nav'))).manifest;
        expect(holder.dashboards).toHaveLength(2);
        expect(holder.apps[0].navigation).toHaveLength(2);
        expect(holder.navigationContributions[0].items).toHaveLength(2);
    });

    it('serves an app whole to whoever may write packages', async () => {
        const { manifest: served } = await answer(holding('studio.access', 'manage_metadata'));
        expect(served.apps[0].navigation).toHaveLength(2);
        expect(served.navigationContributions[0].items).toHaveLength(2);
    });

    it('judges a doc and a book of the package by the package they belong to, and stamps nothing', async () => {
        const body = { id: 'com.example.crm', version: '1.0.0', docs: [{ name: 'page', content: 'TEXT' }], books: [{ ...BOOKS[0], _packageId: undefined }] };
        const reader = await answer(holding('setup.access'), body);
        expect(reader).toMatchObject({ docs: [], books: [] });
        const holder = await answer(holding('setup.access', 'crm.docs'), body);
        expect(holder.docs).toEqual([{ name: 'page', content: 'TEXT' }]);
        expect(holder.books).toHaveLength(1);
        expect(holder.books[0]._packageId).toBeUndefined();
    });

    it('keeps an export\'s own keys, and narrows its items alike', async () => {
        const exported = {
            id: 'com.example.crm', version: '1.0.0', label: 'CRM', withheldMaps: [{ type: 'connector', name: 'c', path: 'providerConfig.headers' }],
            i18n: { defaultLocale: 'en', supportedLocales: ['en'], sourceLocale: 'en' },
            skills: manifest().skills, viewItems: [{ name: 'v', requiredPermissions: ['crm.board'] }],
        };
        const served = await createPackageAnswer(sources(holding('setup.access')))(exported, 'export');
        expect(served).toEqual({
            ...exported, skills: [{ name: 's', label: 'S' }], viewItems: [], leftOut: [
                { type: 'view', count: 1, reason: 'not_readable' },
                { type: 'skill', count: 1, names: ['s'], reason: 'served_in_part' },
            ],
        });
    });

    it('carries the starting data of an export, and of no other answer', async () => {
        const body = { id: 'com.example.crm', version: '1.0.0', data: [{ object: 'crm_lead', records: [{ name: 'R' }] }] };
        const one = createPackageAnswer(sources(holding('setup.access')));
        expect(await one(body, 'export')).toEqual(body);
        expect(await one(body)).toEqual({ ...body, data: [{ object: 'crm_lead', records: [] }] });
    });

    it('carries the starting data of an export to the callers the type `seed` is served to', async () => {
        const seeds = [{ object: 'crm_lead', mode: 'upsert', records: [{ name: 'R' }] }, { object: 'crm_task', records: [] }];
        const body = { id: 'com.example.crm', version: '1.0.0', data: seeds };
        const refusal = { status: 403, code: 'PERMISSION_DENIED', message: 'no' } as const;
        const rules = { typeReadRefusal: metaTypeReadRefusal, itemReadGate: createMetaItemReadGate, policy: STORED_VERSION_DOOR_POLICY };
        const caller = holding('setup.access');
        // Today the type's own door serves it to every reader of a package.
        expect(metaTypeReadRefusal('GET', 'seed', caller)).toBeUndefined();
        expect(await packageAnswerOf(rules, sources(caller))(body, 'export')).toEqual(body);
        // Refused there, by the type or for the item, it is refused here.
        const left = {
            ...body, data: [{ ...seeds[0], records: [] }, seeds[1]], leftOut: [{ type: 'seed', count: 1, reason: 'not_readable' }],
        };
        const byType = { ...rules, typeReadRefusal: (_m: unknown, type: unknown) => (type === 'seed' ? refusal : undefined) };
        const byItem = { ...rules, itemReadGate: () => async () => ({ kind: 'refuse', refusal: { reason: 'absent' } }) as never };
        for (const refusing of [byType, byItem]) {
            expect(await packageAnswerOf(refusing, sources(caller))(body, 'export')).toEqual(left);
        }
    });

    it('names in an export how many items of a type it leaves out for the caller, and no name of them', async () => {
        const exported = {
            id: 'com.example.crm', version: '1.0.0', dashboards: manifest().dashboards, datasources: manifest().datasources,
            leftOut: [{ type: 'external_catalog', count: 1, reason: 'database_snapshot' }],
        };
        const narrowed: any = await createPackageAnswer(sources(holding('setup.access')))(exported, 'export');
        expect(narrowed.leftOut).toEqual([
            ...exported.leftOut,
            { type: 'dashboard', count: 1, reason: 'not_readable' },
            { type: 'datasource', count: 1, reason: 'not_readable' },
        ]);
        const { leftOut: _none, ...whole } = exported;
        const reader = createPackageAnswer(sources(holding('setup.access', 'crm.board', 'manage_platform_settings')));
        expect(await reader(whole, 'export')).not.toHaveProperty('leftOut');
        expect(await createPackageAnswer(sources(holding('setup.access')))(whole)).not.toHaveProperty('leftOut');
    });

    it('names in an export each item it serves in part, and says nothing of what the part holds', async () => {
        const group = { id: 'g', type: 'group', children: [{ id: 'g1', type: 'object' }] };
        const exported = {
            id: 'com.example.crm', version: '1.0.0',
            apps: [
                { name: 'crm', navigation: [{ id: 'a', type: 'object' }, { id: 'hidden_board', type: 'object', requiredPermissions: ['crm.nav'] }] },
                // Its menu is rebuilt by the gate and loses nothing: served whole.
                { name: 'open', navigation: [group] },
            ],
            navigationContributions: [
                { app: 'setup', items: [{ id: 'c' }, { id: 'hidden_page', requiredPermissions: ['crm.nav'] }] },
                { app: 'sales', items: [group] },
            ],
            views: [{ name: 'lead', list: { type: 'grid' }, listViews: { all: {}, hidden_list: { requiredPermissions: ['crm.nav'] } } }],
            skills: [...manifest().skills, { label: 'no name', instructions: 'PROMPT' }, { name: 'bare', label: 'B' }],
        };
        const read = (caller: Record<string, unknown>) => createPackageAnswer(sources(caller))(exported, 'export') as Promise<any>;
        const reader = await read(holding('setup.access'));
        expect(reader.leftOut).toEqual([
            { type: 'app', count: 1, names: ['crm'], reason: 'served_in_part' },
            { type: 'navigationContributions', count: 1, reason: 'served_in_part' },
            { type: 'view', count: 1, names: ['lead'], reason: 'served_in_part' },
            { type: 'skill', count: 2, names: ['s'], reason: 'served_in_part' },
        ]);
        expect(JSON.stringify(reader)).not.toMatch(/hidden_|crm\.nav|PROMPT/);
        // Whoever reads every item whole gets the file as it is, with no list.
        expect(JSON.stringify(await read(holding('setup.access', 'manage_metadata')))).toBe(JSON.stringify(exported));
        // And only an export names them.
        expect(await createPackageAnswer(sources(holding('setup.access')))(exported)).not.toHaveProperty('leftOut');
    });

    it('compares what was served with what was asked only for an export', async () => {
        const stringify = vi.spyOn(JSON, 'stringify');
        try {
            const compared = async (form?: 'export') => {
                stringify.mockClear();
                await createPackageAnswer(sources(holding('setup.access')))(manifest(), form);
                return stringify.mock.calls.length;
            };
            expect(await compared()).toBe(0);
            expect(await compared('export')).toBeGreaterThan(0);
        } finally {
            stringify.mockRestore();
        }
    });

    it('reads each list once for a whole list of packages, and changes no input', async () => {
        const reads: string[] = [];
        const one = createPackageAnswer(sources(holding('setup.access'), reads));
        const body = { ...record(), manifest: { ...manifest(), docs: [{ name: 'page' }] } };
        const before = structuredClone(body);
        for (let i = 0; i < 3; i += 1) await one(body);
        expect(body).toEqual(before);
        expect(reads.length).toBe(new Set(reads).size);
    });

    it('answers nothing for a body that is no package shape', async () => {
        expect(await answer(holding('studio.access'), 'S3')).toBeUndefined();
        expect(await answer(holding('studio.access'), [record()])).toBeUndefined();
    });
});

describe('the type `package` on the metadata doors', () => {
    it('is the same answer on the item gate and on the list gate', async () => {
        const src = () => sources(holding('setup.access'));
        const expected = await answer(holding('setup.access'));
        const item = await createMetaItemReadGate(src(), 'package', 'x', [record()], STORED_VERSION_DOOR_POLICY)(record());
        expect(item).toEqual({ kind: 'serve', document: expected });
        expect(await createMetaListReadGate(src(), 'package')([record()])).toEqual([expected]);
    });

    it('is read by the callers `/packages` admits', () => {
        const type = 'package';
        for (const capability of ['studio.access', 'setup.access']) {
            expect(metaTypeReadRefusal('GET', type, holding(capability))).toBeUndefined();
        }
        for (const caller of [holding(), holding('manage_metadata'), holding('manage_platform_settings')]) {
            expect(metaTypeReadRefusal('GET', type, caller)).toMatchObject({ status: 403, code: 'PERMISSION_DENIED' });
        }
        expect(metaTypeReadRefusal('GET', type, undefined)).toMatchObject({ status: 401 });
    });
});

describe('a served package saved over the same version', () => {
    const author = holding('studio.access', 'manage_metadata');

    it('keeps what the answer withheld from this caller', async () => {
        const stored = manifest();
        const one = createPackageAnswer(sources(author));
        const served = await one(stored);
        expect(await manifestKeepingWithheld({ ...served, name: 'CRM 2' }, stored, one)).toEqual({ ...stored, name: 'CRM 2' });
    });

    it('completes nothing in a collection whose type the caller may not read', async () => {
        const stored = manifest();
        const one = createPackageAnswer(sources(author));
        const served = await one(stored);
        expect(served).not.toHaveProperty('datasources');
        const datasources = [{ name: 'pg', driver: 'postgres', config: { host: 'h' } }];
        const kept: any = await manifestKeepingWithheld({ ...served, datasources }, stored, one);
        expect(kept).toEqual({ ...stored, datasources });
    });

    it('is the author\'s own under another version or id', async () => {
        const stored = manifest();
        const one = createPackageAnswer(sources(author));
        for (const change of [{ version: '1.0.1' }, { id: 'com.example.other' }]) {
            const incoming = { ...(await one(stored)), ...change };
            expect(await manifestKeepingWithheld(incoming, stored, one)).toBe(incoming);
        }
    });

    it.each([['with', true], ['without', false]])('on the publish route, %s a host answer', async (_n, wired) => {
        const stored = manifest();
        const answer = createPackageAnswer(sources(author));
        const served = wired ? await answer(stored) : await createPackageAnswer(sources({ isSystem: true }))(stored);
        const publish = vi.fn(async () => ({ success: true }));
        let handler: any;
        registerPackageRoutes(
            { post: (_path: string, h: unknown) => { handler = h; } } as never,
            () => ({ publish, get: async (id: string, version: string) => ({ id, version, manifest: stored }) }) as never,
            '/api/v1',
            {
                resolveTenancyPosture: async () => undefined,
                resolveExecutionContext: async () => author,
                ...(wired ? { resolvePackageAnswer: async () => answer } : {}),
            },
        );
        const res: any = { json: () => undefined, header: () => res, status: () => res };
        await handler({ params: {}, query: {}, method: 'POST', body: { manifest: { ...served, name: 'CRM 2' }, metadata: {} } }, res);
        expect(publish).toHaveBeenCalledWith({ manifest: { ...stored, name: 'CRM 2' }, metadata: {} });
    });
});
