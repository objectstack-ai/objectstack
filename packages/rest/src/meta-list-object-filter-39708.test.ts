// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39708] `GET /api/v1/meta/:type?object=` and `?id=` on every list type.
 *
 * The list's closed query set admits `object` and `id` on every type, and the
 * list chain read `id` only on `app` and `object` only on `view` and `form`, so
 * on every other type both answered `200` with every item. Each type is now
 * ruled (`./meta-list-object-filter.ts`):
 *
 *  - a type whose items bind ONE object narrows to that object's items
 *    (`META_LIST_OBJECT_BINDINGS`), and refuses an empty or bracketed filter as
 *    the view list does;
 *  - a type no key of whose items names an object refuses `?object=` with
 *    `400 VALIDATION_ERROR`, before any store read, with a reason true of the
 *    type; `?id=` is refused so on every type but `app`;
 *  - a type whose items reference objects but not one at one key of the
 *    listed item (`META_LIST_OBJECT_FILTER_UNRULED`: an app's navigation, a
 *    field's stored row name, a pull job's mapping, a skill's context pack)
 *    answers as before.
 *
 * Pinned at `RestServer`'s list route over a protocol double (the runtime
 * dispatcher's twin is held equal to this route by
 * `meta-list-projection-parity.test.ts` in `@objectstack/runtime`). Each
 * refusal pin asserts the status, the nested `error.code` and that the store
 * was never read; each preservation pin asserts the items served.
 */
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { DEFAULT_METADATA_TYPE_REGISTRY, getMetadataTypeSchema } from '@objectstack/spec/kernel';
import { ObjectExtensionSchema } from '@objectstack/spec/data';
// Pays `@objectstack/objectql`'s first load at collection, never inside a clocked case
// (the source under test imports it lazily; `check:test-source-alias`).
import '@objectstack/objectql';
import { RestServer } from './rest-server';
import {
    META_LIST_OBJECT_BINDINGS,
    META_LIST_OBJECT_FILTER_UNRULED,
    metaListFilterNotServedRefusal,
    metaListItemObject,
} from './meta-list-object-filter';

/** One item bound to `lead`, one to `account`, and (where the binding is optional or nested) one bound to none. */
const STORE: Record<string, any[]> = {
    action: [
        { name: 'convert', objectName: 'lead', type: 'script' },
        { name: 'merge', objectName: 'account', type: 'script' },
        { name: 'global_help', type: 'url' },
    ],
    ai_context: [{ name: 'lead_brief', object: 'lead' }, { name: 'account_brief', object: 'account' }],
    assignment_rule: [{ name: 'route_leads', object: 'lead' }, { name: 'route_accounts', object: 'account' }],
    data: [{ name: 'lead_rows', object: 'lead', records: [] }, { name: 'account_rows', object: 'account', records: [] }],
    dataset: [{ name: 'lead_metrics', object: 'lead' }, { name: 'account_metrics', object: 'account' }],
    knowledge_source: [
        { name: 'lead_notes', source: { kind: 'object', object: 'lead', content: ['notes'] } },
        { name: 'account_notes', source: { kind: 'object', object: 'account', content: ['notes'] } },
    ],
    mapping: [{ name: 'lead_feed', targetObject: 'lead' }, { name: 'account_feed', targetObject: 'account' }],
    object_extension: [{ name: 'lead_ext', extend: 'lead' }, { name: 'account_ext', extend: 'account' }],
    page: [
        { name: 'lead_record', type: 'record', object: 'lead' },
        { name: 'account_record', type: 'record', object: 'account' },
        { name: 'home', type: 'app' },
    ],
    seed: [{ name: 'lead_seed', object: 'lead' }, { name: 'account_seed', object: 'account' }],
    sharing_rule: [{ name: 'share_leads', object: 'lead' }, { name: 'share_accounts', object: 'account' }],
    tool: [{ name: 'lead_lookup', objectName: 'lead' }, { name: 'account_lookup', objectName: 'account' }, { name: 'calculator' }],
    webhook: [{ name: 'lead_changed', object: 'lead' }, { name: 'account_changed', object: 'account' }],
    // No key of the item names an object (an `object` item is one; a cube names its base in SQL).
    agent: [{ name: 'helper', skills: ['lead_skill'] }],
    analytics_cube: [{ name: 'lead_cube', sql: 'lead' }],
    doc: [{ name: 'guide', content: 'x' }],
    object: [{ name: 'lead', fields: {} }, { name: 'account', fields: {} }],
    package: [{ id: 'crm', name: 'crm' }],
    // Unruled: reference objects, not one at one key of the listed item.
    hook: [{ name: 'on_lead', object: 'lead' }, { name: 'on_many', object: ['lead', 'account'] }, { name: 'on_all', object: '*' }],
    report: [{ name: 'by_stage', dataset: 'lead_metrics' }],
    job: [{ name: 'lead_pull', pull: { mapping: 'lead_feed' } }, { name: 'sweep' }],
    skill: [{ name: 'lead_skill', context: 'lead_brief', tools: ['get_record_context'] }],
    // A field row is named `object.field`; a row whose body states its column `name` is listed under that name.
    field: [{ name: 'lead.score', type: 'number' }, { name: 'rating', type: 'text' }],
    // The steps the chain already had.
    view: [{ name: 'lead_all', object: 'lead', viewKind: 'list' }, { name: 'account_all', object: 'account', viewKind: 'list' }],
    form: [{ name: 'lead.intake', object: 'lead' }, { name: 'account.intake', object: 'account' }],
    app: [
        { name: 'crm', navigation: [{ id: 'nav_leads', type: 'object', label: 'Leads', objectName: 'lead' }] },
        { name: 'helpdesk', navigation: [{ id: 'nav_accounts', type: 'object', label: 'Accounts', objectName: 'account' }] },
    ],
};

function mockServer() {
    return {
        get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(),
        listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
    };
}

function makeRes() {
    const res: any = { statusCode: 200, body: undefined };
    res.status = (c: number) => { res.statusCode = c; return res; };
    res.json = (b: any) => { res.body = b; return res; };
    res.send = () => res;
    res.header = () => res;
    res.setHeader = () => res;
    res.write = () => true;
    res.end = () => res;
    return res;
}

function boot() {
    const protocol = {
        getMetaTypes: vi.fn(async () => ({ types: Object.keys(STORE) })),
        getMetaItems: vi.fn(async ({ type }: any) => JSON.parse(JSON.stringify(STORE[type] ?? []))),
    };
    const rest: any = new RestServer(mockServer() as any, protocol as any, {} as any);
    rest.resolveExecCtx = async () => ({ userId: 'u_admin', isSystem: false, systemPermissions: ['manage_metadata', 'studio.access'] });
    rest.registerRoutes();
    const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === '/api/v1/meta/:type');
    const list = async (type: string, query: Record<string, string> = {}) => {
        protocol.getMetaItems.mockClear();
        const res = makeRes();
        await route.handler({ method: 'GET', path: `/api/v1/meta/${type}`, params: { type }, query, body: {}, headers: {} }, res);
        const body = res.body;
        const items: any[] | undefined = res.statusCode === 200
            ? (Array.isArray(body) ? body : body?.items)
            : undefined;
        return {
            status: res.statusCode as number,
            code: (body?.error?.code ?? body?.code) as string | undefined,
            // The recognition step's refusal is nested (`{ error: { code, message } }`), the chain's flat.
            message: (typeof body?.error === 'string' ? body.error : body?.error?.message ?? body?.message) as string | undefined,
            names: items?.map((i) => i?.name),
            storeRead: protocol.getMetaItems.mock.calls.length > 0,
        };
    };
    return list;
}

const list = boot();

describe('[#39708] a type whose items bind one object narrows ?object= to that object', () => {
    for (const type of Object.keys(META_LIST_OBJECT_BINDINGS)) {
        it(`GET /meta/${type}?object=lead keeps the items bound to lead`, async () => {
            const all = await list(type);
            const lead = await list(type, { object: 'lead' });
            const wanted = STORE[type].filter((i) => metaListItemObject(type, i) === 'lead').map((i) => i.name);
            expect(wanted.length).toBeGreaterThan(0);
            expect(all.names!.length).toBeGreaterThan(wanted.length);
            expect({ status: lead.status, names: lead.names }).toEqual({ status: 200, names: wanted });
            const none = await list(type, { object: 'nope' });
            expect({ status: none.status, names: none.names }).toEqual({ status: 200, names: [] });
        });

        it(`GET /meta/${type}?object= (empty) and ?object[]=lead are refused as the view list refuses them`, async () => {
            for (const query of [{ object: '' }, { 'object[]': 'lead' }, { 'object[0]': 'lead' }] as Record<string, string>[]) {
                const answer = await list(type, query);
                expect({ status: answer.status, code: answer.code, names: answer.names }, JSON.stringify(query))
                    .toEqual({ status: 400, code: 'VALIDATION_ERROR', names: undefined });
                expect(answer.message).toMatch(new RegExp(`list every ${type} you can see\\.$`));
            }
        });
    }

    it('an item that binds no object is in no object\'s list (an optional binding)', async () => {
        expect((await list('page', { object: 'lead' })).names).toEqual(['lead_record']);
        expect((await list('tool', { object: 'lead' })).names).toEqual(['lead_lookup']);
        expect((await list('action')).names).toContain('global_help');
        expect((await list('action', { object: 'lead' })).names).toEqual(['convert']);
    });

    it('each binding is a key the type\'s schema declares, so no filter reads a key no item carries', () => {
        const pathIn = (schema: z.ZodType, path: readonly string[]): boolean => {
            let at: any = z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' });
            for (const key of path) {
                const props = at?.properties ?? Object.assign({}, ...((at?.anyOf ?? at?.oneOf ?? []) as any[]).map((v) => v?.properties ?? {}));
                at = props?.[key];
                if (!at) return false;
            }
            return at.type === 'string';
        };
        // `object_extension` has no registered type schema; `data` is the
        // stack's seed datasets (`manifest.data`), the `seed` shape.
        const schemaOf = (type: string): z.ZodType | undefined =>
            type === 'object_extension' ? (ObjectExtensionSchema as unknown as z.ZodType)
                : getMetadataTypeSchema(type === 'data' ? 'seed' : type);
        const undeclared = Object.entries(META_LIST_OBJECT_BINDINGS)
            .filter(([type, path]) => { const s = schemaOf(type); return !s || !pathIn(s, path); })
            .map(([type, path]) => `${type}: ${path.join('.')}`);
        expect(undeclared).toEqual([]);
    });
});

describe('[#39708] a type no key of whose items names an object refuses ?object=, before any read', () => {
    for (const type of ['agent', 'analytics_cube', 'doc', 'object', 'package']) {
        it(`GET /meta/${type}?object=lead is 400 VALIDATION_ERROR and the store is never read`, async () => {
            const answer = await list(type, { object: 'lead' });
            expect({ status: answer.status, code: answer.code, storeRead: answer.storeRead })
                .toEqual({ status: 400, code: 'VALIDATION_ERROR', storeRead: false });
            expect(answer.message).toMatch(new RegExp(`^Query parameter 'object' is not served on the '${type}' list`));
            expect(answer.message).toMatch(new RegExp(`Leave the parameter out to list every ${type} you can see\\.$`));
            // Any value, the empty one too.
            expect((await list(type, { object: '' })).status).toBe(400);
        });
    }

    it('the refusal\'s reason is true of the type: none says its items bind no object', () => {
        const reason = (type: string) => metaListFilterNotServedRefusal(type, { object: 'lead' })?.message ?? '';
        for (const type of ['agent', 'doc', 'package', 'picklist', 'queue']) {
            expect(reason(type), type).toContain(': no key of its items names an object, so no object name could narrow it.');
        }
        // An `object` item is an object; a cube names its base table in SQL.
        expect(reason('object')).toContain(': each item is an object itself, not an item bound to one');
        expect(reason('object')).toContain('send ?names=NAME');
        expect(reason('analytics_cube')).toContain(': a cube names its base table or statement in raw SQL (`sql`)');
        for (const type of ['agent', 'analytics_cube', 'object']) expect(reason(type)).not.toMatch(/bind no object/);
    });

    it('no registered type it refuses declares a key that names an object, or an item that binds one', () => {
        // The class guard: a type whose items bind an object (at a key of the
        // item, or through another item it names) is filtered or unruled,
        // never refused. Read from each refused type's schema, at any depth:
        // the keys that name an object, and the keys that name an item
        // binding one (a dataset, a mapping, a context pack). `object` is
        // exempt: its item IS an object, and the objects its parts name
        // (actions, list views) are parts of that definition.
        const BINDING_KEYS = /^(object|objectName|objects|targetObject|sourceObject|requiresObject|dataset|mapping|context)$/;
        const bindingPaths = (schema: z.ZodType): string[] => {
            const root: any = z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' });
            const defs: Record<string, any> = root.$defs ?? {};
            const hits = new Set<string>();
            const seen = new Set<string>();
            const walk = (n: any, path: string, depth: number): void => {
                if (!n || typeof n !== 'object' || depth > 14) return;
                if (n.$ref) {
                    const key = String(n.$ref).split('/').pop()!;
                    if (seen.has(`${key}@${path}`)) return;
                    seen.add(`${key}@${path}`);
                    walk(defs[key], path, depth + 1);
                    return;
                }
                for (const comb of ['anyOf', 'oneOf', 'allOf']) for (const v of n[comb] ?? []) walk(v, path, depth + 1);
                if (n.items) walk(n.items, `${path}[]`, depth + 1);
                if (n.additionalProperties && typeof n.additionalProperties === 'object') walk(n.additionalProperties, `${path}{*}`, depth + 1);
                for (const [k, v] of Object.entries(n.properties ?? {})) {
                    const at = path ? `${path}.${k}` : k;
                    if (BINDING_KEYS.test(k)) hits.add(at);
                    walk(v, at, depth + 1);
                }
            };
            walk(root, '', 0);
            return [...hits];
        };
        const refused = DEFAULT_METADATA_TYPE_REGISTRY.map((e) => e.type)
            .filter((type) => metaListFilterNotServedRefusal(type, { object: 'lead' }) !== undefined);
        // Control: the walk sees a binding where one is declared.
        expect(bindingPaths(getMetadataTypeSchema('job')!)).toContain('pull.mapping');
        expect(bindingPaths(getMetadataTypeSchema('app')!)).toContain('navigation[].objectName');
        expect(refused).toContain('agent');
        const binding = refused
            .filter((type) => type !== 'object')
            .flatMap((type) => { const s = getMetadataTypeSchema(type); return s ? bindingPaths(s).map((p) => `${type}: ${p}`) : []; });
        expect(binding).toEqual([]);
    });

    it('control: the list without the parameter is still served', async () => {
        const answer = await list('agent');
        expect({ status: answer.status, names: answer.names, storeRead: answer.storeRead })
            .toEqual({ status: 200, names: ['helper'], storeRead: true });
    });
});

describe('[#39708] ?id= is read on the app list alone', () => {
    for (const type of ['view', 'form', 'page', 'agent', 'object', 'hook', 'package']) {
        it(`GET /meta/${type}?id=x is 400 VALIDATION_ERROR and the store is never read`, async () => {
            const answer = await list(type, { id: STORE[type][0].name });
            expect({ status: answer.status, code: answer.code, storeRead: answer.storeRead })
                .toEqual({ status: 400, code: 'VALIDATION_ERROR', storeRead: false });
            expect(answer.message).toMatch(new RegExp(`^Query parameter 'id' is not served on the '${type}' list`));
        });
    }

    it('the refusal points at ?names=, except on the package list, which refuses ?names=', () => {
        expect(metaListFilterNotServedRefusal('view', { id: 'x' })?.message).toContain('?names=NAME');
        expect(metaListFilterNotServedRefusal('package', { id: 'x' })?.message).not.toContain('names');
    });

    it('control: ?id= still narrows the app list', async () => {
        expect((await list('app', { id: 'crm' })).names).toEqual(['crm']);
    });
});

describe('[#39708] unruled types answer ?object= as before, and the existing steps are unchanged', () => {
    for (const type of META_LIST_OBJECT_FILTER_UNRULED) {
        it(`${type}: neither read nor refused`, () => {
            expect(metaListFilterNotServedRefusal(type, { object: 'lead' })).toBeUndefined();
            expect(Object.prototype.hasOwnProperty.call(META_LIST_OBJECT_BINDINGS, type)).toBe(false);
        });
    }

    it('GET /meta/hook?object=lead answers every hook, as it did', async () => {
        expect((await list('hook', { object: 'lead' })).names).toEqual(['on_lead', 'on_many', 'on_all']);
    });

    // Each of these items reaches an object, but not at one key of the listed
    // item, so the list neither narrows nor refuses: an app names one per
    // navigation item; a field row's object is on the stored row's name, which
    // a row whose body states its column name is not listed under; a pull job
    // and a skill reach theirs through another item (a mapping, a context pack).
    for (const type of ['app', 'field', 'job', 'skill']) {
        it(`GET /meta/${type}?object=lead answers every ${type}, as it did, and reads the list`, async () => {
            const answer = await list(type, { object: 'lead' });
            expect({ status: answer.status, names: answer.names, storeRead: answer.storeRead })
                .toEqual({ status: 200, names: STORE[type].map((i) => i.name), storeRead: true });
        });
    }

    it('?id= still narrows the app list with ?object= beside it', async () => {
        expect((await list('app', { id: 'crm', object: 'lead' })).names).toEqual(['crm']);
    });

    it('view and form keep their own steps', async () => {
        expect((await list('view', { object: 'lead' })).names).toEqual(['lead_all']);
        expect((await list('form', { object: 'lead' })).names).toEqual(['lead.intake']);
    });
});
