// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43562] Following a refused save: for each type, an administrator saves an
 * installed app's item in place, is refused, does what the refusal says, and
 * the save is accepted.
 *
 * The business case: a help-desk app is installed. Its administrator (or the
 * assistant acting for them) wants a field on the ticket, one more ticket
 * source, another permission set on the agent position, one more right on the
 * agent's set, and their own version of a page, the app's menu, a dataset, a
 * help page, a manual, a form and an import mapping. None of it is in reach of
 * "edit the source artifact and redeploy".
 *
 * Every request goes through the real `HttpDispatcher` doors over a real store
 * and protocol (`__fixtures__/permission-set-adjustment-rig.ts`), and the
 * follow-up request takes its route from the refusal's own text, so a sentence
 * that names another route fails here. It lives in this package because the two
 * Setup doors do (`position-adjustment.ts`, `permission-set-adjustment.ts`).
 * What each sentence says, word for word and under the REST door's bound, is
 * pinned in `packages/metadata-protocol/src/protocol.refused-save-names-the-way-43562.test.ts`.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import '@objectstack/metadata';
import { InMemoryActionActivationStore } from '@objectstack/objectql';
import { bootAdjustmentRig, useRigHome, dropRigHome, destroyRigs, ADMIN } from './__fixtures__/permission-set-adjustment-rig.js';

beforeAll(useRigHome);
afterAll(dropRigHome);
afterEach(destroyRigs);

const DESK = 'com.example.desk';
const PAIR = `${DESK}.custom`;
const VERSION = '2.3.0';
/** A kernel package: it has no pair, and Setup adjusts none of its sets or positions. */
const KERNEL = 'com.example.kernel';

const AGENT_OBJECTS = { desk_ticket: { allowRead: true, allowCreate: true } };

/** What the app ships, by type: the manifest collection, and the item. */
const SHIPPED: Readonly<Record<string, { collection: string; item: Record<string, unknown> & { name: string } }>> = {
    object: {
        collection: 'objects',
        item: {
            name: 'desk_ticket', label: 'Ticket', sharingModel: 'private',
            fields: {
                title: { name: 'title', label: 'Title', type: 'text' },
                status: { name: 'status', label: 'Status', type: 'text' },
            },
        },
    },
    picklist: { collection: 'picklists', item: { name: 'desk_source', label: 'Source', options: [{ value: 'email', label: 'Email' }] } },
    position: { collection: 'positions', item: { name: 'desk_agent', label: 'Agent', permissionSets: ['desk_agent_access'] } },
    permission: { collection: 'permissions', item: { name: 'desk_agent_access', label: 'Agent access', objects: AGENT_OBJECTS } },
    page: { collection: 'pages', item: { name: 'desk_settings', label: 'Settings', type: 'app', regions: [] } },
    app: { collection: 'apps', item: { name: 'desk', label: 'Desk' } },
    dataset: {
        collection: 'datasets',
        item: {
            name: 'desk_metrics', label: 'Metrics', object: 'desk_ticket',
            dimensions: [{ name: 'status', label: 'Status', field: 'status', type: 'string' }],
            measures: [{ name: 'ticket_count', label: 'Tickets', aggregate: 'count' }],
        },
    },
    doc: { collection: 'docs', item: { name: 'desk_index', label: 'Index', content: '# Index' } },
    book: { collection: 'books', item: { name: 'desk_manual', label: 'Manual', groups: [{ key: 'start', label: 'Start', pages: ['desk_index'] }] } },
    mapping: {
        collection: 'mappings',
        item: {
            name: 'desk_feed', label: 'Feed', sourceFormat: 'csv', targetObject: 'desk_ticket',
            fieldMapping: [{ source: 'Title', target: 'title' }], mode: 'insert',
        },
    },
    form: { collection: 'forms', item: { name: 'desk_ticket.quick', object: 'desk_ticket', label: 'Quick', type: 'simple', sections: [{ fields: ['title'] }] } },
};

const kernelFlow = (name: string) => ({
    name, label: 'Probe', type: 'autolaunched', status: 'active',
    nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'end', type: 'end', label: 'End' }],
    edges: [{ id: 'e1', source: 'start', target: 'end' }],
});
const kernelAction = (name: string) => ({ name, label: 'Probe', objectName: 'sys_probe', type: 'url', target: '/probe' });

/** The types a declared override replaces whole. */
const REPLACED_WHOLE = ['page', 'app', 'dataset', 'doc', 'book', 'mapping', 'form'] as const;

const answeredStatus = (result: any): number | undefined => result?.response?.status;

interface Answer { status: number; code: string | undefined; message: string; data: any }

async function boot() {
    const rig = await bootAdjustmentRig();
    const manifest: Record<string, unknown> = { id: DESK, name: 'desk', version: VERSION, type: 'app', namespace: 'desk' };
    for (const { collection, item } of Object.values(SHIPPED)) manifest[collection] = [item];
    // A second set the app ships, for the position to be given.
    (manifest.permissions as unknown[]).push({ name: 'desk_reports', label: 'Reports', objects: { desk_ticket: { allowRead: true } } });
    rig.engine.registerApp(manifest as any);
    rig.engine.registerApp({
        id: KERNEL, name: 'kernel', version: '1.0.0', type: 'module', namespace: 'sys', scope: 'system',
        pages: [{ name: 'sys_probe_page', label: 'Probe', type: 'app', regions: [] }],
        picklists: [{ name: 'sys_probe_list', label: 'Probe', options: [{ value: 'one', label: 'One' }] }],
        positions: [{ name: 'sys_probe_position', label: 'Probe', permissionSets: ['sys_probe_set'] }],
        permissions: [{ name: 'sys_probe_set', label: 'Probe', objects: {} }],
        objects: [{ name: 'sys_probe', label: 'Probe', sharingModel: 'private', fields: { title: { name: 'title', label: 'Title', type: 'text' } } }],
        flows: [kernelFlow('sys_probe_flow')],
        actions: [kernelAction('sys_probe_action')],
    } as any);
    await rig.engine.syncSchemas();
    await rig.protocol.ensureCustomizationPackage({ basePackageId: DESK });

    const answered = (result: any): Answer => {
        const response = result?.response;
        return {
            status: response?.status, code: response?.body?.error?.code,
            message: String(response?.body?.error?.message ?? ''), data: response?.body?.data ?? response?.body,
        };
    };
    /** `PUT /meta/:type/:name[?package=]`. */
    const putMeta = async (type: string, name: string, body: unknown, packageId?: string) => answered(
        await rig.dispatcher.handleMetadata(`/${type}/${name}`, ADMIN(), 'PUT', body, packageId === undefined ? {} : { package: packageId }),
    );
    /** `PUT /security/…`. */
    const putSecurity = async (path: string, body: unknown) => answered(await rig.dispatcher.handleSecurity(path, 'PUT', body, {}, ADMIN()));
    /** The active rows stored under a type. */
    const stored = async (type: string) => ((await rig.engine.find('sys_metadata', { where: { type }, context: { isSystem: true } })) ?? [])
        .map((r: any) => ({ name: r.name, package_id: r.package_id ?? null, state: r.state }));
    /** The item as shipped, changed in place: the save every case below starts from. */
    const editInPlace = (type: string, packageId?: string) => {
        const { item } = SHIPPED[type]!;
        return putMeta(type, item.name, { ...item, label: 'Changed in place' }, packageId);
    };
    return { ...rig, putMeta, putSecurity, stored, editInPlace };
}

/** The one route of shape `PUT /api/v1/…/:name…` a refusal names, its `:name` filled in. */
function routeOf(message: string, name: string): string {
    const routes = [...message.matchAll(/PUT \/api\/v1(\/[\w/-]+\/:name(?:\/\w+)?)/g)].map((m) => m[1]!);
    expect(routes, message).toHaveLength(1);
    return routes[0]!.replace(':name', name);
}

const metaRouteOf = (message: string, name: string) => {
    const [, root, type, item, ...rest] = routeOf(message, name).split('/');
    expect([root, item, rest], message).toEqual(['meta', name, []]);
    return type!;
};

describe('[#43562] an installed app\'s item: the refused save, then the way it names', () => {
    for (const from of [undefined, DESK, PAIR]) {
        const door = from === undefined ? 'naming no package' : from === DESK ? 'naming the app\'s package' : 'naming the pair';
        const code = from === DESK ? 'ITEM_LOCKED' : 'NOT_OVERRIDABLE';

        it(`object, ${door}: an \`object_extension\` in the pair adds the field`, async () => {
            const rig = await boot();
            const refused = await rig.editInPlace('object', from);
            expect(refused, refused.message).toMatchObject({ status: 403, code });
            const type = metaRouteOf(refused.message, 'desk_ticket');
            const saved = await rig.putMeta(type, 'desk_ticket', {
                extend: 'desk_ticket', label: 'Case', fields: { region__c: { type: 'text', label: 'Region' } },
            }, PAIR);
            expect(saved.status, saved.message).toBe(200);
            expect(await rig.stored('object_extension')).toEqual([{ name: 'desk_ticket', package_id: PAIR, state: 'active' }]);
            expect(await rig.stored('object')).toEqual([]);
        });

        it(`picklist, ${door}: a \`picklist_extension\` in the pair adds the value`, async () => {
            const rig = await boot();
            const refused = await rig.editInPlace('picklist', from);
            // A code-only type: the same code whatever package the save names.
            expect(refused, refused.message).toMatchObject({ status: 403, code: 'NOT_OVERRIDABLE' });
            const type = metaRouteOf(refused.message, 'desk_source');
            const saved = await rig.putMeta(type, 'desk_source', {
                extend: 'desk_source', options: [{ value: 'trade_show__c', label: 'Trade show' }],
            }, PAIR);
            expect(saved.status, saved.message).toBe(200);
            expect(await rig.stored('picklist_extension')).toEqual([{ name: 'desk_source', package_id: PAIR, state: 'active' }]);
            expect((rig.engine.registry as any).resolvePicklistOptions('desk_source', PAIR).map((o: any) => o.value))
                .toEqual(['email', 'trade_show__c']);
        });

        it(`position, ${door}: the adjustment in Setup gives it another permission set`, async () => {
            const rig = await boot();
            const refused = await rig.editInPlace('position', from);
            expect(refused, refused.message).toMatchObject({ status: 403, code });
            const route = routeOf(refused.message, 'desk_agent');
            expect(route.startsWith('/security/')).toBe(true);
            const saved = await rig.putSecurity(route.slice('/security'.length), { addSets: [{ name: 'desk_reports' }] });
            expect(saved.status, saved.message).toBe(200);
            expect(saved.data).toMatchObject({ package: DESK, customizationPackage: PAIR, outcome: 'saved' });
            expect(await rig.stored('position_extension')).toEqual([{ name: 'desk_agent', package_id: PAIR, state: 'active' }]);
        });

        it(`permission, ${door}: the adjustment in Setup changes a cell`, async () => {
            const rig = await boot();
            const refused = await rig.editInPlace('permission', from);
            expect(refused, refused.message).toMatchObject({ status: 403, code });
            const route = routeOf(refused.message, 'desk_agent_access');
            expect(route.startsWith('/security/')).toBe(true);
            const saved = await rig.putSecurity(route.slice('/security'.length), {
                permissionSet: { objects: { desk_ticket: { ...AGENT_OBJECTS.desk_ticket, allowEdit: true } } }, confirmWidening: true,
            });
            expect(saved.status, saved.message).toBe(200);
            expect(await rig.stored('permission_extension')).toEqual([{ name: 'desk_agent_access', package_id: PAIR, state: 'active' }]);
        });
    }

    for (const type of REPLACED_WHOLE) {
        it(`${type}, naming the app's package: a declared override in the pair replaces it`, async () => {
            const rig = await boot();
            const { item } = SHIPPED[type]!;
            const refused = await rig.editInPlace(type, DESK);
            expect(refused, refused.message).toMatchObject({ status: 403, code: 'ITEM_LOCKED' });
            expect(metaRouteOf(refused.message, item.name)).toBe(type);
            expect(refused.message).toContain('`overrides: {package, basedOn}` naming this package and its version');
            const body = { ...item, label: 'Ours' };
            const saved = await rig.putMeta(type, item.name, { ...body, overrides: { package: DESK, basedOn: VERSION } }, PAIR);
            expect(saved.status, saved.message).toBe(200);
            expect(await rig.stored(type)).toEqual([{ name: item.name, package_id: PAIR, state: 'active' }]);

            // The declaration is load-bearing: the same body without it is refused.
            const undeclared = await (await boot()).putMeta(type, item.name, body, PAIR);
            expect(undeclared.status, undeclared.message).toBe(403);
        });
    }
});

describe('[#43562] what each sentence says of a kernel or platform item is true', () => {
    it('a kernel package has no pair, so a page and a picklist of one have none to save into', async () => {
        const rig = await boot();
        const ensured = await rig.protocol.ensureCustomizationPackage({ basePackageId: KERNEL }).then(() => undefined, (e: any) => e);
        expect({ status: ensured?.statusCode ?? ensured?.status }).toEqual({ status: 409 });

        for (const [type, name] of [['page', 'sys_probe_page'], ['picklist', 'sys_probe_list']] as const) {
            const refused = await rig.putMeta(type, name, { name, label: 'Mine' }, KERNEL);
            expect(refused.status, refused.message).toBe(403);
            expect(refused.message, type).toContain('A kernel package has no such pair.');
        }
        const page = await rig.putMeta('page', 'sys_probe_page', {
            name: 'sys_probe_page', label: 'Mine', type: 'app', regions: [], overrides: { package: KERNEL, basedOn: '1.0.0' },
        }, `${KERNEL}.custom`);
        expect(page.status, page.message).toBeGreaterThanOrEqual(400);
        const list = await rig.putMeta('picklist_extension', 'sys_probe_list', {
            extend: 'sys_probe_list', options: [{ value: 'two__c', label: 'Two' }],
        }, `${KERNEL}.custom`);
        expect(list.status, list.message).toBeGreaterThanOrEqual(400);
        expect([...await rig.stored('page'), ...await rig.stored('picklist_extension')]).toEqual([]);
    });

    it('Setup adjusts no platform position, no audience and no platform permission set', async () => {
        const rig = await boot();
        for (const name of ['sys_probe_position', 'everyone']) {
            const answer = await rig.putSecurity(`/positions/${name}/adjustment`, { addSets: [{ name: 'desk_reports' }] });
            expect({ status: answer.status, code: answer.code }, `${name}: ${answer.message}`).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
        }
        const position = await rig.putMeta('position', 'sys_probe_position', { name: 'sys_probe_position', label: 'Mine' }, KERNEL);
        expect(position.message).toContain('An audience, built-in or platform position takes no adjustment.');

        const set = await rig.putSecurity('/permission-sets/sys_probe_set/adjustment', { permissionSet: { objects: { desk_ticket: { allowRead: true } } }, confirmWidening: true });
        expect({ status: set.status, code: set.code }, set.message).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
        const permission = await rig.putMeta('permission', 'sys_probe_set', { name: 'sys_probe_set', label: 'Mine', objects: {} }, KERNEL);
        expect(permission.message).toContain('not a platform set');
        expect([...await rig.stored('position_extension'), ...await rig.stored('permission_extension')]).toEqual([]);
    });

    it('a kernel page, flow and action saved with no package: refused, then saved under a new name in a writable package', async () => {
        const rig = await boot();
        await rig.protocol.installPackage({
            manifest: { id: 'com.example.ours', name: 'ours', version: '1.0.0', type: 'app', namespace: 'ours', dependencies: { [KERNEL]: '*' } },
        } as any);
        for (const [type, body] of [
            ['page', (name: string) => ({ name, label: 'Mine', type: 'app', regions: [] })],
            ['flow', kernelFlow],
            ['action', kernelAction],
        ] as const) {
            const refused = await rig.putMeta(type, `sys_probe_${type}`, body(`sys_probe_${type}`));
            expect(refused, refused.message).toMatchObject({ status: 403, code: 'NOT_OVERRIDABLE' });
            expect(refused.message, type).toContain('ernel objects are not customizable in this version');
            expect(refused.message, type).toContain('under a new name');
            expect(refused.message, type).not.toContain(`${KERNEL}.custom`);
            const saved = await rig.putMeta(type, `ours_${type}`, body(`ours_${type}`), 'com.example.ours');
            expect(saved.status, saved.message).toBe(200);
            expect(await rig.stored(type)).toEqual([{ name: `ours_${type}`, package_id: 'com.example.ours', state: 'active' }]);
        }

        // The switch the action's sentence also names takes a kernel action.
        rig.engine.setActionActivationStore(new InMemoryActionActivationStore());
        const off = answeredStatus(await rig.dispatcher.handleActions('/_activation/sys_probe/sys_probe_action', 'POST', { enabled: false }, ADMIN()));
        expect(off).toBe(200);
        expect(rig.engine.isActionEnabled('sys_probe_action')).toBe(false);
    });

    it('a kernel package with a pair an earlier version created: the declaration the sentence names is accepted', async () => {
        const rig = await boot();
        const pair = `${KERNEL}.custom`;
        await rig.protocol.installPackage({
            manifest: { id: pair, name: 'kernel-custom', version: '0.1.0', type: 'app', namespace: 'sys_custom', dependencies: { [KERNEL]: '*' } },
        } as any);
        const body = { name: 'sys_probe_page', label: 'Mine', type: 'app', regions: [] };
        const refused = await rig.putMeta('page', 'sys_probe_page', body);
        expect(refused, refused.message).toMatchObject({ status: 403, code: 'NOT_OVERRIDABLE' });
        expect(refused.message).toContain(`declare an override from '${pair}'`);
        const saved = await rig.putMeta('page', 'sys_probe_page', { ...body, overrides: { package: KERNEL, basedOn: '1.0.0' } }, pair);
        expect(saved.status, saved.message).toBe(200);
    });
});
