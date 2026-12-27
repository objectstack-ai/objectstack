// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which addresses an install answer, a ledger entry and the installed-apps
 * listing name as open to callers who are not signed in. The endpoint matcher is a stand-in here, so each of
 * its answers can be given; the real one, asked through a real install, a
 * restart and an upgrade, is `installed-app-endpoints.dogfood.test.ts`. The
 * public forms are judged by the form doors' own resolution over a stand-in
 * protocol; on a real server they are `installed-app-open-forms.dogfood.test.ts`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel, type PluginContext } from '@objectstack/core';
import type { ApiEndpointMatch } from '@objectstack/spec/contracts';
import type { InstalledManifestEntry } from './local-manifest-source.js';
import {
    listOpenAddresses, openAddressesAtInstall, openAddressesOfPackages, recordOpenAddresses,
    type InstalledOpenAddress, type PublicFormServices,
} from './marketplace-install-local-open-addresses.js';

const APP = 'com.qa.gamma';
const at = (path: string) => `/api/v1/apps/gamma/${path}`;
const api = (name: string, path: string, authRequired?: boolean) => ({
    name, method: 'GET', path: at(path), ...(authRequired === undefined ? {} : { authRequired }),
});
const listed = (name: string, path: string, packageId = APP): InstalledOpenAddress =>
    ({ kind: 'endpoint', method: 'GET', path: at(path), name, packageId });

/** What the package records say, and what the matcher answers for a path (the declaration itself unless `answers` says otherwise). */
let packages: Array<{ manifest: { id: string; apis?: unknown } }>;
let answers: Record<string, { name: string; authRequired: boolean } | undefined>;
let services: Record<string, unknown>;
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
const ctx = {
    logger,
    getService: (name: string) => {
        if (!(name in services)) throw new Error(`no ${name}`);
        return services[name];
    },
} as unknown as PluginContext;

beforeEach(() => {
    vi.clearAllMocks();
    packages = [];
    answers = {};
    services = {
        objectql: { registry: { getAllPackages: () => packages } },
        metadata: {
            matchEndpoint: async ({ method, path }: { method: string; path: string }) => {
                if (path in answers) return answers[path] && { endpoint: { method, path, ...answers[path] }, params: {} };
                const item = packages.flatMap((p) => (p.manifest.apis ?? []) as any[]).map((a) => a.metadata ?? a).find((a) => a.path === path);
                return item && { endpoint: { authRequired: true, ...item }, params: {} };
            },
        },
    };
});

const atInstall = (previous?: Pick<InstalledManifestEntry, 'openAddresses'> | null, unit = [APP]) =>
    openAddressesAtInstall(ctx, APP, unit, previous);

describe('what an install lists', () => {
    it('each endpoint that needs no sign-in, by path, and none of the others', async () => {
        packages = [
            { manifest: { id: APP, apis: [api('gamma_b', 'b', false), api('gamma_items', 'items'), api('gamma_a', 'a', false), api('gamma_c', 'c', true)] } },
            { manifest: { id: 'com.qa.other', apis: [api('other_open', 'other', false)] } },
        ];
        const open = [listed('gamma_a', 'a'), listed('gamma_b', 'b')];
        expect(await atInstall()).toEqual({ record: { openAddresses: open }, answer: { openAddresses: open } });
    });

    it('not one the server leaves out, and not one whose route another package keeps', async () => {
        packages = [{ manifest: { id: APP, apis: [api('gamma_out', 'out', false), api('gamma_lost', 'lost', false), api('gamma_open', 'open', false)] } }];
        answers = { [at('out')]: undefined, [at('lost')]: { name: 'zzz_booted', authRequired: false } };
        expect((await atInstall()).answer.openAddresses).toEqual([listed('gamma_open', 'open')]);
    });

    it('every package of an app that installs several, and an item that carries its body in an envelope', async () => {
        packages = [
            { manifest: { id: APP, apis: [{ name: 'gamma_open', metadata: api('gamma_open', 'open', false) }] } },
            { manifest: { id: 'com.qa.member', apis: [api('member_open', 'member', false)] } },
        ];
        expect((await atInstall(null, ['com.qa.member', APP])).record.openAddresses)
            .toEqual([listed('member_open', 'member', 'com.qa.member'), listed('gamma_open', 'open')]);
    });

    it('over an installed version, marks the ones that version had not opened; the record carries no mark', async () => {
        packages = [{ manifest: { id: APP, apis: [api('renamed', 'open', false), api('gamma_new', 'new', false)] } }];
        const open = [listed('gamma_new', 'new'), listed('renamed', 'open')];
        expect(await atInstall({ openAddresses: [listed('gamma_open', 'open'), listed('gamma_gone', 'gone')] })).toEqual({
            record: { openAddresses: open },
            answer: { openAddresses: [{ ...open[0], new: true }, open[1]] },
        });
        // A version that opened none: all of them are new.
        expect((await atInstall({})).answer.openAddresses?.map((address) => address.new)).toEqual([true, true]);
        // A version whose own list could not be read: nothing to compare with, so none is marked.
        expect((await atInstall({ openAddresses: null })).answer.openAddresses).toEqual(open);
    });

    it.each([
        ['the app opens none', () => { packages = [{ manifest: { id: APP, apis: [api('gamma_items', 'items')] } }]; }],
        ['the app declares no endpoint', () => { packages = [{ manifest: { id: APP } }]; }],
        ['nothing here serves endpoints', () => { services.metadata = {}; }],
        ['there is no metadata service', () => { delete services.metadata; }],
        ['there is no data engine', () => { delete services.objectql; }],
    ])('no key at all when %s', async (_, arrange) => {
        packages = [{ manifest: { id: APP, apis: [api('gamma_open', 'open', false)] } }];
        arrange();
        expect(await atInstall()).toEqual({ record: {}, answer: {} });
        expect(logger.warn).not.toHaveBeenCalled();
    });

    it('a matcher that cannot be read: `null` on both, which no other answer is, and the log says why', async () => {
        packages = [{ manifest: { id: APP, apis: [api('gamma_open', 'open', false)] } }];
        services.metadata = { matchEndpoint: async () => { throw new Error('store down'); } };
        expect(await atInstall()).toEqual({ record: { openAddresses: null }, answer: { openAddresses: null } });
        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(String(logger.warn.mock.calls[0][0])).toMatch(/com\.qa\.gamma.*store down/);
    });
});

describe('what a boot keeps in the install record', () => {
    const entry = (openAddresses?: InstalledOpenAddress[] | null) =>
        ({ manifestId: APP, ...(openAddresses !== undefined ? { openAddresses } : {}) }) as InstalledManifestEntry;
    const write = vi.fn();
    const boot = (kept: InstalledManifestEntry) => recordOpenAddresses(ctx, { write }, [{ entry: kept, unit: [APP] }]);

    beforeEach(() => {
        packages = [{ manifest: { id: APP, apis: [api('gamma_open', 'open', false)] } }];
    });

    it('an install that kept no list gets one, and the log names what opened', async () => {
        const kept = entry();
        await boot(kept);
        expect(write).toHaveBeenCalledExactlyOnceWith(kept);
        expect(kept.openAddresses).toEqual([listed('gamma_open', 'open')]);
        expect(logger.info.mock.calls.map(String).join()).toContain(`GET ${at('open')}`);
    });

    it.each([
        ['the list it opens', undefined, [listed('gamma_open', 'open')]],
        ['nothing, when it opens none', { [at('open')]: undefined }, undefined],
    ])('one whose list the install could not read keeps %s', async (_, answered, expected) => {
        answers = answered ?? {};
        const kept = entry(null);
        await boot(kept);
        expect(write).toHaveBeenCalledExactlyOnceWith(kept);
        expect(kept.openAddresses).toEqual(expected);
    });

    it('a list that still holds is not written again', async () => {
        await boot(entry([listed('gamma_open', 'open')]));
        expect(write).not.toHaveBeenCalled();
        expect(logger.info).not.toHaveBeenCalled();
    });

    it('a list of addresses that are no longer served goes', async () => {
        answers = { [at('open')]: undefined };
        const kept = entry([listed('gamma_open', 'open')]);
        await boot(kept);
        expect(write).toHaveBeenCalledTimes(1);
        expect(kept).not.toHaveProperty('openAddresses');
    });

    it.each([
        ['nothing here can be asked', () => { delete services.metadata; }, 0],
        ['the matcher cannot be read', () => { services.metadata = { matchEndpoint: async () => { throw new Error('store down'); } }; }, 1],
    ])('the kept list stays when %s', async (_, arrange, warned) => {
        arrange();
        const kept = entry([listed('gamma_gone', 'gone')]);
        await boot(kept);
        expect(write).not.toHaveBeenCalled();
        expect(kept.openAddresses).toEqual([listed('gamma_gone', 'gone')]);
        expect(logger.warn).toHaveBeenCalledTimes(warned);
    });
});

describe('what the installed-apps listing serves', () => {
    const MEMBER = 'com.qa.member';
    const loaded = (manifestId: string, openAddresses?: InstalledOpenAddress[] | null, unit = [manifestId]) =>
        ({ entry: { manifestId, ...(openAddresses !== undefined ? { openAddresses } : {}) } as InstalledManifestEntry, unit });
    const down = () => { services.metadata = { matchEndpoint: async () => { throw new Error('store down'); } }; };

    beforeEach(() => {
        packages = [
            { manifest: { id: APP, apis: [api('gamma_open', 'open', false)] } },
            { manifest: { id: MEMBER, apis: [api('member_open', 'member', false)] } },
            { manifest: { id: 'com.qa.closed', apis: [api('closed_items', 'closed')] } },
            { manifest: { id: 'com.qa.booted', apis: [api('booted_open', 'booted', false)] } },
        ];
    });

    it('what each app opens now, whatever its record keeps, and no app that opens none', async () => {
        const served = await listOpenAddresses(ctx, [
            loaded(APP, [listed('gamma_gone', 'gone')], [MEMBER, APP]), loaded('com.qa.closed', [listed('closed_items', 'closed')]),
        ]);
        expect([...served]).toEqual([[APP, [listed('member_open', 'member', MEMBER), listed('gamma_open', 'open')]]]);
    });

    it.each([
        ['cannot be read', down, 1],
        ['is not there to ask', () => { delete services.metadata; }, 0],
    ])('the kept list when the matcher %s, and `null` for a list the install could not read either', async (_, arrange, warned) => {
        arrange();
        const kept = [listed('gamma_kept', 'kept')];
        const served = await listOpenAddresses(ctx, [loaded(APP, kept), loaded(MEMBER, null), loaded('com.qa.closed')]);
        expect([...served]).toEqual([[APP, kept], [MEMBER, null]]);
        // Once for the listing, not once per app.
        expect(logger.warn).toHaveBeenCalledTimes(warned);
    });

    it('one question per declared endpoint of the listed apps, and one walk of the package records', async () => {
        const matchEndpoint = vi.spyOn(services.metadata as any, 'matchEndpoint');
        const getAllPackages = vi.spyOn((services.objectql as any).registry, 'getAllPackages');
        await listOpenAddresses(ctx, [loaded(APP), loaded(MEMBER), loaded('com.qa.closed')]);
        expect(matchEndpoint).toHaveBeenCalledTimes(3);
        expect(getAllPackages).toHaveBeenCalledTimes(1);
    });
});

describe('the exported question, for a host with no install-local ledger', () => {
    const registry = {
        getAllPackages: () => [
            { manifest: { id: APP, apis: [api('gamma_open', 'open', false), api('gamma_lost', 'lost', false), api('gamma_items', 'items', true)] } },
            { manifest: { id: 'com.qa.other', apis: [api('other_open', 'other', false)] } },
        ],
    };
    const endpoint = (name: string, path: string, authRequired: boolean) =>
        ({ endpoint: { ...api(name, path), authRequired }, params: {} }) as unknown as ApiEndpointMatch;
    const served: Record<string, ApiEndpointMatch> = {
        [at('open')]: endpoint('gamma_open', 'open', false),
        [at('lost')]: endpoint('zzz_booted', 'lost', false),
        [at('items')]: endpoint('gamma_items', 'items', true),
        [at('other')]: endpoint('other_open', 'other', false),
    };
    const metadata = { matchEndpoint: async ({ path }: { path: string }) => served[path] };

    it('lists the endpoint that is served without a sign-in; not one that lost its route, needs a sign-in or is another package\'s', async () => {
        expect(await openAddressesOfPackages(metadata, registry, [APP])).toEqual([listed('gamma_open', 'open')]);
    });

    it('an empty list for a package the registry does not hold', async () => {
        expect(await openAddressesOfPackages(metadata, registry, ['com.qa.absent'])).toEqual([]);
    });

    it('rejects with what the matcher threw, so a store that cannot be read is never "none"', async () => {
        const cause = new Error('store down');
        await expect(openAddressesOfPackages({ matchEndpoint: async () => { throw cause; } }, registry, [APP])).rejects.toBe(cause);
    });
});

describe('the public forms an app opens', () => {
    const on = (slug: string, more: Record<string, unknown> = {}) => ({ enabled: true, allowAnonymous: true, publicLink: `/forms/${slug}`, ...more });
    const form = (key: string, sharing?: unknown, _packageId = APP) =>
        ({ name: `gamma_item.${key}`, object: 'gamma_item', type: 'simple', sharing, _packageId });
    const open = (key: string, slug: string, packageId = APP): InstalledOpenAddress =>
        ({ kind: 'form', method: 'GET', path: `/_console/f/${slug}`, name: `gamma_item.${key}`, packageId });
    let items: Record<string, unknown[]>;
    const getMetaItems = vi.fn(async ({ type }: { type: string }) => ({ items: items[type] ?? [] }));

    beforeEach(() => {
        packages = [{ manifest: { id: APP, apis: [api('gamma_open', 'open', false)] } }];
        items = { form: [form('contact', on('contact'))], object: [{ name: 'gamma_item', fields: { organization_id: { type: 'lookup' } } }] };
        services.protocol = { getMetaItems };
    });

    it('are listed beside its endpoints, each as the page a person opens', async () => {
        const both = [open('contact', 'contact'), listed('gamma_open', 'open')];
        expect(await atInstall()).toEqual({ record: { openAddresses: both }, answer: { openAddresses: both } });
        // One the replaced version had not opened is new; a record an older server wrote names endpoints alone.
        expect((await atInstall({ openAddresses: [listed('gamma_open', 'open')] })).answer.openAddresses)
            .toEqual([{ ...both[0], new: true }, both[1]]);
    });

    it('an address is written so that it can be opened and printed whatever its slug holds', async () => {
        items.form = [form('contact', on('ask us\u001b[2K'))];
        expect((await atInstall()).answer.openAddresses?.[0]).toEqual(open('contact', 'ask%20us%1B%5B2K'));
    });

    it.each([
        ['its link is off', () => [form('contact', on('contact', { enabled: false }))]],
        ['it asks for a sign-in', () => [form('contact', on('contact', { allowAnonymous: false }))]],
        ['it has no address', () => [form('contact', on('contact', { publicLink: undefined })), form('bare')]],
        ['its expiry has passed', () => [form('contact', on('contact', { expiresAt: '2020-01-01T00:00:00Z' }))]],
        ['another body withdraws it', () => [form('contact', on('contact')), form('contact', on('contact', { enabled: false }), 'com.qa.other')]],
        ['another form is served at its address', () => [form('first', on('contact'), 'com.qa.other'), form('contact', on('contact'))]],
        ['another package ships it', () => [form('contact', on('contact'), 'com.qa.other')]],
    ])('not one when %s', async (_, forms) => {
        items.form = forms();
        expect((await atInstall()).answer.openAddresses).toEqual([listed('gamma_open', 'open')]);
    });

    it('not one the tenancy posture withholds, and a tenancy service that cannot be read makes the list unknown', async () => {
        services.tenancy = { posture: 'isolated' };
        expect((await atInstall()).answer.openAddresses).toEqual([listed('gamma_open', 'open')]);

        const getKernel = (getServiceAsync: () => Promise<unknown>) => () => ({ getServiceAsync });
        const over = (getServiceAsync: () => Promise<unknown>) =>
            openAddressesAtInstall({ ...ctx, getKernel: getKernel(getServiceAsync) } as unknown as PluginContext, APP, [APP], null);
        expect((await over(async () => services.tenancy)).answer.openAddresses).toEqual([listed('gamma_open', 'open')]);
        expect((await over(async () => { throw new Error('tenancy down'); })).answer).toEqual({ openAddresses: null });
        // Never registered, as a real kernel says it: no wall, so the form is open.
        expect((await over(() => new ObjectKernel().getServiceAsync('tenancy'))).answer.openAddresses).toEqual([open('contact', 'contact'), listed('gamma_open', 'open')]);
    });

    it('forms that cannot be read make the whole list unknown, and the kept lists stand in on the listing', async () => {
        services.protocol = { getMetaItems: async () => { throw new Error('store down'); } };
        expect(await atInstall()).toEqual({ record: { openAddresses: null }, answer: { openAddresses: null } });
        const kept = [open('contact', 'contact')];
        const served = await listOpenAddresses(ctx, [{ entry: { manifestId: APP, openAddresses: kept } as InstalledManifestEntry, unit: [APP] }]);
        expect([...served]).toEqual([[APP, kept]]);
    });

    it('are listed where nothing serves endpoints, and a boot records them and logs them as forms', async () => {
        delete services.metadata;
        const kept = { manifestId: APP } as InstalledManifestEntry;
        await recordOpenAddresses(ctx, { write: vi.fn() }, [{ entry: kept, unit: [APP] }]);
        expect(kept.openAddresses).toEqual([open('contact', 'contact')]);
        expect(logger.info.mock.calls.map(String).join()).toContain('public form /_console/f/contact');
    });

    it('take one reading of the forms however many apps are listed, and none when no app is', async () => {
        items.form = [form('contact', on('contact')), form('more', on('more')), form('member', on('member'), 'com.qa.member')];
        const entry = (manifestId: string) => ({ entry: { manifestId } as InstalledManifestEntry, unit: [manifestId] });
        const served = await listOpenAddresses(ctx, [entry(APP), entry('com.qa.member')]);
        expect(served.get('com.qa.member')).toEqual([open('member', 'member', 'com.qa.member')]);
        expect(served.get(APP)).toHaveLength(3);
        expect(getMetaItems.mock.calls.filter(([request]) => request.type === 'form')).toHaveLength(1);
        getMetaItems.mockClear();
        await listOpenAddresses(ctx, []);
        expect(getMetaItems).not.toHaveBeenCalled();
    });

    it('a host that hands no form services over is answered with the endpoints, as before', async () => {
        const metadata = services.metadata as Parameters<typeof openAddressesOfPackages>[0];
        const registry = { getAllPackages: () => packages };
        expect(await openAddressesOfPackages(metadata, registry, [APP])).toEqual([listed('gamma_open', 'open')]);
        expect(await openAddressesOfPackages(metadata, registry, [APP], { protocol: { getMetaItems } as unknown as PublicFormServices['protocol'] }))
            .toEqual([open('contact', 'contact'), listed('gamma_open', 'open')]);
    });
});
