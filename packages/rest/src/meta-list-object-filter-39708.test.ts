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
 *  - a type whose items reach no object (no key of them names one, and no
 *    item they name reaches one, at any depth), and the object list, refuse
 *    `?object=` with `400 VALIDATION_ERROR`, before any store read, with a
 *    reason true of the type (`META_LIST_OBJECT_FILTER_REFUSED`, a closed
 *    list); `?id=` is refused so on every ruled type but `app`;
 *  - [#40386] a type whose items state none, one or several objects, or the
 *    `'*'` wildcard, in keys of their own (`META_LIST_OBJECT_STATEMENTS`)
 *    narrows to the items that state that object or the wildcard (the
 *    `[#40386]` block below pins each type);
 *  - a type whose items reach objects only through other items, or whose
 *    object is not on the listed item (`META_LIST_OBJECT_FILTER_UNRULED`: a
 *    field's stored row name, a package's seed datasets, a report's or a
 *    dashboard's datasets, a pull job's mapping, a skill's context pack, an
 *    agent's skills, a position's permission sets, a queue's positions, a
 *    book's audience) answers as before;
 *  - a type in none of these tables (a plugin-registered type, a segment that
 *    names no type) answers both parameters as before: nothing is refused by
 *    default;
 *  - every spelling the list is read under (`META_URL_TO_SINGULAR`, the
 *    snake_case plurals the transports' own fold leaves unfolded included)
 *    answers as its canonical type does.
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
import { ExternalCatalogSchema, ObjectExtensionSchema, PicklistExtensionSchema } from '@objectstack/spec/data';
import { PermissionExtensionSchema } from '@objectstack/spec/security';
import { META_URL_TO_SINGULAR, PLURAL_TO_SINGULAR, canonicalMetaUrlType } from '@objectstack/spec/shared';
// Pays `@objectstack/objectql`'s first load at collection, never inside a clocked case
// (the source under test imports it lazily; `check:test-source-alias`).
import '@objectstack/objectql';
import { RestServer } from './rest-server';
import {
    META_LIST_OBJECT_BINDINGS,
    META_LIST_OBJECT_FILTER_REFUSED,
    META_LIST_OBJECT_FILTER_UNRULED,
    META_LIST_OBJECT_STATEMENTS,
    metaListFilterNotServedRefusal,
    metaListItemObject,
} from './meta-list-object-filter';

/** One item bound to `lead`, one to `account`, and (where the binding is optional or nested) one bound to none. */
const STORE: Record<string, any[]> = {
    action: [
        { name: 'convert', objectName: 'lead', type: 'script' },
        { name: 'merge', objectName: 'account', type: 'script' },
        { name: 'global_help', type: 'url' },
        // A bundle-collected action carries its owner as `object`.
        { name: 'qualify', object: 'lead', type: 'script' },
        // [#40385] The placeholder owners of an object-less action: the canonical `global`, the legacy `*`.
        { name: 'global_search', objectName: 'global', type: 'url' },
        { name: 'legacy_help', object: '*', type: 'url' },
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
    // Refused: no key of the item names an object, and no item it names reaches one (an `object` item is one).
    capability: [{ name: 'crm.export', label: 'Export' }],
    doc: [{ name: 'guide', content: 'x' }],
    email_template: [{ name: 'welcome', subject: 'Hi', bodyHtml: '<p>Hi</p>' }],
    object: [{ name: 'lead', fields: {} }, { name: 'account', fields: {} }],
    picklist: [{ name: 'industry', options: [{ label: 'Tech', value: 'tech' }] }],
    // Unruled: reach objects only through other items, or not on the listed item.
    agent: [{ name: 'helper', skills: ['lead_skill'] }],
    // (A book's `audience.permissionSet` reaches objects; the fixture states none, so the caller is in its audience.)
    book: [{ name: 'sales_handbook', groups: [] }],
    // An installed-package record: its identity is on its manifest.
    package: [{ manifest: { id: 'crm', name: 'CRM', data: [{ object: 'lead', records: [] }] } }],
    position: [{ name: 'sales_rep', permissionSets: ['lead_editor'] }],
    queue: [{ name: 'intake', members: [{ type: 'position', value: 'sales_rep' }] }],
    report: [{ name: 'by_stage', dataset: 'lead_metrics' }],
    job: [{ name: 'lead_pull', pull: { mapping: 'lead_feed' } }, { name: 'sweep' }],
    skill: [{ name: 'lead_skill', context: 'lead_brief', tools: ['get_record_context'] }],
    // A field row is named `object.field`; a row whose body states its column `name` is listed under that name.
    field: [{ name: 'lead.score', type: 'number' }, { name: 'rating', type: 'text' }],
    // The steps the chain already had.
    view: [{ name: 'lead_all', object: 'lead', viewKind: 'list' }, { name: 'account_all', object: 'account', viewKind: 'list' }],
    form: [{ name: 'lead.intake', object: 'lead' }, { name: 'account.intake', object: 'account' }],
    // [#40386] Filtered by each item's own statement (`META_LIST_OBJECT_STATEMENTS`): none, one,
    // several, or the `'*'` wildcard.
    hook: [
        { name: 'on_lead', object: 'lead' }, { name: 'on_many', object: ['lead', 'account'] },
        { name: 'on_all', object: '*' }, { name: 'on_account', object: 'account' }, { name: 'on_some', object: ['account', '*'] },
    ],
    flow: [
        { name: 'lead_created', type: 'autolaunched', nodes: [{ id: 'start', type: 'start', config: { objectName: 'lead', triggerType: 'record-after-create' } }] },
        { name: 'account_updated', type: 'autolaunched', nodes: [{ id: 'start', type: 'start', config: { objectName: 'account', triggerType: 'record-after-update' } }] },
        // A time-relative sweep binds `timeRelative.object` (before `objectName`, as the engine binds it).
        { name: 'lead_expiry', type: 'autolaunched', nodes: [{ id: 'start', type: 'start', config: { objectName: 'account', schedule: { type: 'interval', intervalMs: 3600000 }, timeRelative: { object: 'lead', dateField: 'expires_on', withinDays: 30 } } }] },
        // No trigger object: a schedule flow and a screen flow whose later nodes read lead.
        { name: 'nightly', type: 'schedule', nodes: [{ id: 'start', type: 'start', config: { objectName: 'lead', schedule: { type: 'cron', expression: '0 2 * * *' } } }] },
        { name: 'wizard', type: 'screen', nodes: [{ id: 'start', type: 'start' }, { id: 'get', type: 'get_record', config: { objectName: 'lead' } }] },
    ],
    api: [
        { name: 'lead_feed', path: '/lead-feed', method: 'GET', type: 'object_operation', objectParams: { object: 'lead', operation: 'find' } },
        { name: 'account_feed', path: '/account-feed', method: 'GET', type: 'object_operation', objectParams: { object: 'account', operation: 'find' } },
        // A flow endpoint states no object itself (a stray `objectParams` on it is read by nothing).
        { name: 'lead_hook', path: '/lead-hook', method: 'POST', type: 'flow', target: 'lead_created', objectParams: { object: 'lead' } },
    ],
    app: [
        { name: 'crm', navigation: [{ id: 'nav_leads', type: 'object', label: 'Leads', objectName: 'lead' }] },
        { name: 'helpdesk', navigation: [{ id: 'nav_accounts', type: 'object', label: 'Accounts', objectName: 'account' }] },
        // Nested under a group, and under an area.
        { name: 'sales', navigation: [{ id: 'grp', type: 'group', label: 'Sales', children: [{ id: 'nav_l', type: 'object', label: 'L', objectName: 'lead' }] }] },
        { name: 'service', areas: [{ id: 'svc', label: 'Service', navigation: [{ id: 'nav_l2', type: 'object', label: 'L', objectName: 'lead' }] }] },
        // A page item names no object.
        { name: 'home', navigation: [{ id: 'nav_home', type: 'page', label: 'Home', pageName: 'home' }] },
    ],
    permission: [
        { name: 'lead_editor', objects: { lead: { allowRead: true, allowEdit: true } } },
        { name: 'account_reader', objects: { account: { allowRead: true } } },
        { name: 'admin_all', objects: { '*': { allowRead: true }, account: { allowRead: true } } },
        { name: 'no_objects', objects: {} },
    ],
    // [#42067] An adjustment is read by its own `objects` keys, as a permission set is; the set it
    // names (`extend`) is not read: `crm_sales_user` grants on lead, yet `sales_trim` adjusts account alone.
    permission_extension: [
        { name: 'lead_editor', extend: 'lead_editor', objects: { lead: { allowDelete: false } } },
        { name: 'crm_sales_user', extend: 'crm_sales_user', objects: { account: { allowExport: false } } },
        { name: 'admin_all', extend: 'admin_all', objects: { '*': { allowExport: false } } },
        { name: 'fields_only', extend: 'lead_editor' },
    ],
    analytics_cube: [
        { name: 'lead_cube', sql: 'lead' }, { name: 'account_cube', sql: ' account ' },
        // A statement base names no object.
        { name: 'won_cube', sql: 'select * from lead' },
    ],
    translation: [
        { name: 'zh_cn', locale: 'zh-CN', objects: { lead: { label: '线索' } } },
        { name: 'ja_jp', locale: 'ja-JP', objects: { account: { label: '取引先' } } },
    ],
    // A plugin-registered type (in the live type set, in none of the tables).
    widget: [{ name: 'lead_widget', object: 'lead' }, { name: 'account_widget', object: 'account' }],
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
        // The protocol reads the list under the full URL-spelling fold (`canonicalizeMetaRequestType`).
        getMetaItems: vi.fn(async ({ type }: any) => JSON.parse(JSON.stringify(STORE[canonicalMetaUrlType(type)] ?? []))),
    };
    const rest: any = new RestServer(mockServer() as any, protocol as any, {} as any);
    // `manage_platform_settings` reaches the datasource and external catalog lists, which are gated before the filter.
    rest.resolveExecCtx = async () => ({ userId: 'u_admin', isSystem: false, systemPermissions: ['manage_metadata', 'studio.access', 'manage_platform_settings'] });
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
            body,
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
        expect((await list('action', { object: 'lead' })).names).toEqual(['convert', 'qualify']);
    });

    it('an action is listed under the object the platform\'s other readers own it by: `objectName`, then `object`', () => {
        expect(metaListItemObject('action', { objectName: 'lead' })).toBe('lead');
        expect(metaListItemObject('action', { object: 'lead' })).toBe('lead');
        expect(metaListItemObject('action', { objectName: 'lead', object: 'account' })).toBe('lead');
        expect(metaListItemObject('action', { objectName: '', object: 'account' })).toBe('account');
        expect(metaListItemObject('action', {})).toBeUndefined();
        // The fallback is the action's alone: a tool binds by `objectName` only.
        expect(metaListItemObject('tool', { object: 'lead' })).toBeUndefined();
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

describe('[#39708] a type whose items reach no object refuses ?object=, before any read', () => {
    for (const type of ['capability', 'doc', 'email_template', 'object', 'picklist']) {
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

    it('the refusal\'s reason is true of the type', () => {
        const reason = (type: string) => metaListFilterNotServedRefusal(type, { object: 'lead' })?.message ?? '';
        for (const type of ['capability', 'connector', 'datasource', 'doc', 'picklist']) {
            expect(reason(type), type).toContain(': no key of its items names an object, so no object name could narrow it.');
        }
        // An `object` item is an object.
        expect(reason('object')).toContain(': each item is an object itself, not an item bound to one');
        expect(reason('object')).toContain('send ?names=NAME');
        expect(reason('object')).not.toMatch(/no key of its items/);
    });

    describe('the class guard: no type whose items reach an object is refused, at any depth', () => {
        // What a key of a listed item names: an object (OBJECT), or an item of
        // another type, which may reach one in turn. `at` matches the key's
        // whole path where the key alone would be ambiguous; `on` limits an
        // entry to the types whose key means this. `control` is where the
        // key is declared: each entry is asserted to match there, so the
        // table holds no key no schema carries.
        //
        // Not a binding, so not here: the package an item belongs to
        // (`_packageId`, a capability's `packageId`, `overrides.package`, a
        // book group's `package` scope). Every item has one; counted, every
        // type would reach every object its package ships, and the refusing
        // arm would be empty.
        const OBJECT = '(object)';
        type Ref = { key: string; at?: RegExp; on?: readonly string[]; names: string; control: readonly [string, string] };
        const REFERENCES: readonly Ref[] = [
            { key: 'object', names: OBJECT, control: ['webhook', 'object'] },
            { key: 'objectName', names: OBJECT, control: ['tool', 'objectName'] },
            { key: 'objects', names: OBJECT, control: ['permission', 'objects'] },
            { key: 'targetObject', names: OBJECT, control: ['mapping', 'targetObject'] },
            { key: 'requiresObject', names: OBJECT, control: ['app', 'navigation[].requiresObject'] },
            { key: 'reference', names: OBJECT, control: ['field', 'reference'] },
            // A cube's base: a bare name is read as the cube's object; the
            // members' `sql` are columns of it, not a second base.
            { key: 'sql', at: /^sql$/, on: ['analytics_cube'], names: OBJECT, control: ['analytics_cube', 'sql'] },
            { key: 'name', at: /^joins\{\*\}\.name$/, on: ['analytics_cube'], names: 'analytics_cube', control: ['analytics_cube', 'joins{*}.name'] },
            { key: 'skills', names: 'skill', control: ['agent', 'skills'] },
            { key: 'context', names: 'ai_context', control: ['skill', 'context'] },
            { key: 'tools', names: 'tool', control: ['skill', 'tools'] },
            { key: 'permissionSets', names: 'permission', control: ['position', 'permissionSets'] },
            { key: 'permissionSet', names: 'permission', control: ['book', 'audience.permissionSet'] },
            { key: 'value', at: /^members\[\]\.value$/, on: ['queue'], names: 'position', control: ['queue', 'members[].value'] },
            { key: 'dataset', names: 'dataset', control: ['report', 'dataset'] },
            { key: 'mapping', names: 'mapping', control: ['job', 'pull.mapping'] },
            { key: 'doc', names: 'doc', control: ['book', 'groups[].pages[].doc'] },
            { key: 'picklist', names: 'picklist', control: ['field', 'picklist'] },
            { key: 'extend', on: ['picklist_extension'], names: 'picklist', control: ['picklist_extension', 'extend'] },
            { key: 'datasource', names: 'datasource', control: ['external_catalog', 'datasource'] },
            { key: 'connector', names: 'connector', control: ['datasource', 'external.connector'] },
        ];

        // The listed item's schema. `object_extension` and the unregistered
        // kinds are read from their own schemas; `data` is the stack's seed
        // datasets, the `seed` shape. `package` has none here: its listed item
        // is the registry record that wraps its manifest (it is unruled).
        const schemaOf = (type: string): z.ZodType | undefined => {
            if (type === 'object_extension') return ObjectExtensionSchema as unknown as z.ZodType;
            if (type === 'picklist_extension') return PicklistExtensionSchema as unknown as z.ZodType;
            if (type === 'external_catalog') return ExternalCatalogSchema as unknown as z.ZodType;
            if (type === 'permission_extension') return PermissionExtensionSchema as unknown as z.ZodType;
            return getMetadataTypeSchema(type === 'data' ? 'seed' : type);
        };
        const pathsOf = (type: string): string[] => {
            const schema = schemaOf(type);
            if (!schema) return [];
            const root: any = z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' });
            const defs: Record<string, any> = root.$defs ?? {};
            const out = new Set<string>();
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
                    out.add(at);
                    walk(v, at, depth + 1);
                }
            };
            walk(root, '', 0);
            return [...out];
        };
        const lastKey = (path: string): string => path.split('.').pop()!.replace(/(\[\]|\{\*\})+$/, '');
        const matches = (ref: Ref, type: string, path: string): boolean =>
            (!ref.on || ref.on.includes(type)) && (ref.at ? ref.at.test(path) : lastKey(path) === ref.key);
        /** The references `type`'s items make: `path → names`. */
        const referencesOf = (type: string): Array<[string, string]> =>
            pathsOf(type).flatMap((path) => REFERENCES.filter((r) => matches(r, type, path)).map((r) => [path, r.names] as [string, string]));
        /** How `type`'s items reach an object (`a.b → type: c → (object)`), or `undefined`; no hop limit. */
        const reach = (type: string, visiting: ReadonlySet<string> = new Set()): string | undefined => {
            if (visiting.has(type)) return undefined;
            for (const [path, names] of referencesOf(type)) {
                if (names === OBJECT) return `${path} → ${OBJECT}`;
                const further = reach(names, new Set([...visiting, type]));
                if (further) return `${path} → ${names}: ${further}`;
            }
            return undefined;
        };
        const universe = [...new Set([
            ...DEFAULT_METADATA_TYPE_REGISTRY.map((e) => e.type), ...Object.values(PLURAL_TO_SINGULAR),
            ...Object.keys(META_LIST_OBJECT_BINDINGS), ...Object.keys(META_LIST_OBJECT_STATEMENTS),
            ...META_LIST_OBJECT_FILTER_UNRULED, 'package',
        ])].sort();
        const refused = universe.filter((type) => metaListFilterNotServedRefusal(type, { object: 'lead' }) !== undefined);

        it('control: each reference key is declared where the table says (no entry is a key no schema carries)', () => {
            const undeclared = REFERENCES
                .filter((r) => !pathsOf(r.control[0]).some((path) => path === r.control[1] && matches(r, r.control[0], path)))
                .map((r) => `${r.key} (${r.control.join(': ')})`);
            expect(undeclared).toEqual([]);
        });

        it('control: the walk follows a reference through other items, with no hop limit', () => {
            expect(reach('job')).toBe(`pull.mapping → mapping: targetObject → ${OBJECT}`);
            // An agent states its write-back object itself (#40902); its
            // skills still reach objects through other items, two hops.
            expect(reach('agent')).toBe(`writeBack.object → ${OBJECT}`);
            expect(referencesOf('agent')).toContainEqual(['skills', 'skill']);
            expect(reach('skill')).toBeDefined();
            expect(reach('queue')).toMatch(/^members\[\]\.value → position: permissionSets → permission: /);
            expect(reach('analytics_cube')).toBe(`sql → ${OBJECT}`);
        });

        it('every refused type but object has a schema here, and its items reach no object', () => {
            expect(refused.filter((type) => type !== 'object' && !schemaOf(type))).toEqual([]);
            const reaching = refused
                .filter((type) => type !== 'object')
                .map((type) => [type, reach(type)] as const)
                .filter(([, how]) => how !== undefined)
                .map(([type, how]) => `${type}: ${how}`);
            expect(reaching).toEqual([]);
        });

        it('the refusing arm is these types (a type added to it is read through this guard first)', () => {
            expect(refused).toEqual([
                'capability', 'connector', 'datasource', 'doc', 'email_template', 'external_catalog', 'object',
                'picklist', 'picklist_extension',
            ]);
            // …and exactly the closed list: no type is refused by default.
            expect(refused).toEqual([...META_LIST_OBJECT_FILTER_REFUSED].sort());
        });

        it('the three places are disjoint, and every type the platform ships is in one of them (or is view or form)', () => {
            const places = [
                Object.keys(META_LIST_OBJECT_BINDINGS), Object.keys(META_LIST_OBJECT_STATEMENTS),
                [...META_LIST_OBJECT_FILTER_UNRULED], [...META_LIST_OBJECT_FILTER_REFUSED], ['view', 'form'],
            ];
            const all = places.flat();
            expect(all.length).toBe(new Set(all).size);
            const shipped = [...new Set([...DEFAULT_METADATA_TYPE_REGISTRY.map((e) => e.type), ...Object.values(META_URL_TO_SINGULAR)])];
            expect(shipped.filter((type) => !all.includes(type)).sort()).toEqual([]);
        });

        it('[#40386] each key a statement reader reads is declared on the type\'s schema (no reader reads a key no item carries)', () => {
            const READS: Record<string, readonly string[]> = {
                hook: ['object'],
                flow: ['nodes[].type', 'nodes[].config'],
                api: ['type', 'objectParams.object'],
                app: ['navigation[].objectName', 'navigation[].children', 'areas[].navigation[].objectName'],
                permission: ['objects'],
                permission_extension: ['objects'],
                translation: ['objects'],
                analytics_cube: ['sql'],
            };
            expect(Object.keys(READS).sort()).toEqual(Object.keys(META_LIST_OBJECT_STATEMENTS).sort());
            const undeclared = Object.entries(READS)
                .flatMap(([type, paths]) => paths.filter((p) => !pathsOf(type).includes(p)).map((p) => `${type}: ${p}`));
            expect(undeclared).toEqual([]);
        });

        it('every unruled type with a schema here reaches an object through the same table (no type is unruled for nothing)', () => {
            const unreached = [...META_LIST_OBJECT_FILTER_UNRULED]
                .filter((type) => schemaOf(type) !== undefined && reach(type) === undefined);
            expect(unreached).toEqual([]);
        });
    });

    it('control: the list without the parameter is still served', async () => {
        const answer = await list('doc');
        expect({ status: answer.status, names: answer.names, storeRead: answer.storeRead })
            .toEqual({ status: 200, names: ['guide'], storeRead: true });
    });
});

describe('[#39708] ?id= is read on the app list alone', () => {
    for (const type of ['view', 'form', 'page', 'agent', 'object', 'hook', 'package', 'doc']) {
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

    // Each of these items reaches an object only through other items, or its
    // object is not on the listed item, so the list neither narrows nor
    // refuses: a field row's object is on the stored row's name, which a row
    // whose body states its column name is not listed under; a package's
    // manifest carries seed datasets; a report, a pull job, a skill, an agent,
    // a position, a queue and a book reach theirs through other items (a
    // dataset, a mapping, a context pack, skills, permission sets, positions).
    for (const type of ['agent', 'book', 'field', 'job', 'package', 'position', 'queue', 'report', 'skill']) {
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

describe('[#39708] a type in none of the tables answers both parameters as before', () => {
    it('a plugin-registered type: ?object= and ?id= are neither read nor refused, and the list is served', async () => {
        for (const query of [{ object: 'lead' }, { object: '' }, { id: 'lead_widget' }] as Record<string, string>[]) {
            expect(metaListFilterNotServedRefusal('widget', query), JSON.stringify(query)).toBeUndefined();
            const answer = await list('widget', query);
            expect({ status: answer.status, names: answer.names, storeRead: answer.storeRead }, JSON.stringify(query))
                .toEqual({ status: 200, names: ['lead_widget', 'account_widget'], storeRead: true });
        }
    });

    it('a segment that names no type is answered by the list\'s type check, as it was, not by this filter', async () => {
        for (const query of [{ object: 'lead' }, { id: 'x' }] as Record<string, string>[]) {
            expect(metaListFilterNotServedRefusal('totally_invented_type', query), JSON.stringify(query)).toBeUndefined();
            const answer = await list('totally_invented_type', query);
            expect({ status: answer.status, code: answer.code, storeRead: answer.storeRead }, JSON.stringify(query))
                .toEqual({ status: 400, code: 'INVALID_REQUEST', storeRead: false });
            expect(answer.message ?? '').not.toMatch(/is not served on the/);
        }
    });
});

describe('[#39708] every spelling the list is read under answers as its canonical type', () => {
    // The transports fold `:type` with the manifest-collection map alone, so
    // these spellings reach the shared decisions unfolded; the list itself is
    // read under the full URL-spelling contract.
    const UNFOLDED_BY_TRANSPORT = Object.keys(META_URL_TO_SINGULAR).filter((spelling) => !(spelling in PLURAL_TO_SINGULAR));

    it('control: the transports\' fold leaves these spellings unfolded', () => {
        expect(UNFOLDED_BY_TRANSPORT.sort()).toEqual([
            'ai_contexts', 'assignment_rules', 'email_templates', 'external_catalogs', 'externalCatalogs', 'fields',
            'knowledge_sources', 'object_extensions', 'objectExtensions', 'picklistExtensions', 'picklist_extensions',
            'permission_extensions', 'position_extensions', 'seeds', 'sharing_rules', 'translations',
        ].sort());
    });

    const PROBES: Record<string, string>[] = [
        { object: 'lead' }, { object: 'nope' }, { object: '' }, { 'object[]': 'lead' }, { id: 'x' }, {},
    ];
    for (const [spelling, type] of Object.entries(META_URL_TO_SINGULAR)) {
        it(`GET /meta/${spelling} answers as GET /meta/${type}`, async () => {
            for (const query of PROBES) {
                const spelled = await list(spelling, query);
                const canonical = await list(type, query);
                expect(
                    { status: spelled.status, code: spelled.code, names: spelled.names, message: spelled.message, storeRead: spelled.storeRead },
                    `${spelling} ${JSON.stringify(query)}`,
                ).toEqual({ status: canonical.status, code: canonical.code, names: canonical.names, message: canonical.message, storeRead: canonical.storeRead });
            }
        });
    }

    it('the snake_case plurals narrow, refuse and stay unchanged as their types do', async () => {
        for (const spelling of ['sharing_rules', 'assignment_rules', 'ai_contexts', 'knowledge_sources', 'seeds', 'object_extensions', 'objectExtensions']) {
            const type = META_URL_TO_SINGULAR[spelling];
            const wanted = STORE[type].filter((i) => metaListItemObject(type, i) === 'lead').map((i) => i.name);
            expect({ status: (await list(spelling, { object: 'lead' })).status, names: (await list(spelling, { object: 'lead' })).names }, spelling)
                .toEqual({ status: 200, names: wanted });
        }
        // A fork type answers `?object=` as before.
        expect((await list('fields', { object: 'lead' })).names).toEqual(['lead.score', 'rating']);
        // [#40386] …and a type read by its items' own statements narrows under its plural too.
        expect((await list('translations', { object: 'lead' })).names).toEqual(['zh_cn']);
        // A refused type's plural is refused, naming the type.
        const refused = await list('email_templates', { object: 'lead' });
        expect({ status: refused.status, code: refused.code, storeRead: refused.storeRead })
            .toEqual({ status: 400, code: 'VALIDATION_ERROR', storeRead: false });
        expect(refused.message).toMatch(/^Query parameter 'object' is not served on the 'email_template' list/);
        // `?id=` on a ruled type's plural is refused.
        expect((await list('sharing_rules', { id: 'share_leads' })).status).toBe(400);
    });
});

describe('[#40386] a type whose items state their objects in their own keys narrows ?object= to them', () => {
    // Ruled B (ruling record 7514472108 on the card): each item by the objects
    // its own keys state, an explicit `'*'` matching every object; read off the
    // listed item alone. Expected names per object, in the list's order.
    const EXPECTED: Record<string, Record<string, string[]>> = {
        hook: {
            lead: ['on_lead', 'on_many', 'on_all', 'on_some'],
            account: ['on_many', 'on_all', 'on_account', 'on_some'],
            // The wildcard is every object's, a name no item states included.
            nope: ['on_all', 'on_some'],
        },
        flow: { lead: ['lead_created', 'lead_expiry'], account: ['account_updated'], nope: [] },
        api: { lead: ['lead_feed'], account: ['account_feed'], nope: [] },
        app: { lead: ['crm', 'sales', 'service'], account: ['helpdesk'], nope: [] },
        permission: { lead: ['lead_editor', 'admin_all'], account: ['account_reader', 'admin_all'], nope: ['admin_all'] },
        // [#42067] By the adjustment's own keys, not its set's.
        permission_extension: { lead: ['lead_editor', 'admin_all'], account: ['crm_sales_user', 'admin_all'], nope: ['admin_all'] },
        translation: { lead: ['zh_cn'], account: ['ja_jp'], nope: [] },
        analytics_cube: { lead: ['lead_cube'], account: ['account_cube'], nope: [] },
    };

    it('the filtered statement types are exactly the ruled eight', () => {
        expect(Object.keys(META_LIST_OBJECT_STATEMENTS).sort())
            .toEqual(['analytics_cube', 'api', 'app', 'flow', 'hook', 'permission', 'permission_extension', 'translation']);
        expect(Object.keys(EXPECTED).sort()).toEqual(Object.keys(META_LIST_OBJECT_STATEMENTS).sort());
        for (const type of Object.keys(META_LIST_OBJECT_STATEMENTS)) {
            expect(META_LIST_OBJECT_FILTER_UNRULED.has(type), type).toBe(false);
            expect(metaListFilterNotServedRefusal(type, { object: 'lead' }), type).toBeUndefined();
        }
    });

    for (const [type, byObject] of Object.entries(EXPECTED)) {
        it(`GET /meta/${type}?object=NAME keeps the items that state NAME (or the wildcard), read once from the store`, async () => {
            const all = await list(type);
            expect({ status: all.status, names: all.names }).toEqual({ status: 200, names: STORE[type].map((i) => i.name) });
            for (const [object, names] of Object.entries(byObject)) {
                const answer = await list(type, { object });
                expect({ status: answer.status, names: answer.names, storeRead: answer.storeRead }, `${type}?object=${object}`)
                    .toEqual({ status: 200, names, storeRead: true });
            }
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

    it('a refused type\'s sentence names the eight among the lists that serve the filter', async () => {
        const answer = await list('doc', { object: 'lead' });
        for (const type of Object.keys(META_LIST_OBJECT_STATEMENTS)) expect(answer.message).toContain(type);
    });

    it('each reader reads the item\'s own keys, and an item that states nothing is no object\'s', () => {
        const read = (type: string, item: Record<string, unknown>) => META_LIST_OBJECT_STATEMENTS[type](item);
        const none = { objects: [], everyObject: false };
        // hook: a blank target states nothing; `'*'` in an array is the wildcard.
        expect(read('hook', { object: '' })).toEqual(none);
        expect(read('hook', { object: [''] })).toEqual(none);
        expect(read('hook', { object: ['lead', '*'] })).toEqual({ objects: ['lead'], everyObject: true });
        // flow: the trigger object only. A multi-event record trigger binds no
        // trigger (the engine refuses it at bind time); a later node's object is not read.
        expect(read('flow', { nodes: [{ type: 'start', config: { objectName: 'lead', triggerType: ['record-after-create', 'record-after-update'] } }] })).toEqual(none);
        expect(read('flow', { type: 'api', nodes: [{ type: 'start', config: { objectName: 'lead' } }] })).toEqual(none);
        expect(read('flow', { nodes: [{ type: 'start', config: { triggerType: 'record-after-create' } }, { type: 'update_record', config: { objectName: 'lead' } }] })).toEqual(none);
        expect(read('flow', { nodes: [{ type: 'start', config: { objectName: 'account', timeRelative: { dateField: 'due' } } }] })).toEqual({ objects: ['account'], everyObject: false });
        // api: only an object-operation endpoint states one.
        expect(read('api', { type: 'object_operation', objectParams: { operation: 'find' } })).toEqual(none);
        expect(read('api', { type: 'proxy', objectParams: { object: 'lead' } })).toEqual(none);
        // app: each object navigation item, deduplicated; no other item kind.
        expect(read('app', { navigation: [
            { type: 'object', objectName: 'lead' }, { type: 'object', objectName: 'lead' }, { type: 'dashboard', dashboardName: 'lead' },
        ] })).toEqual({ objects: ['lead'], everyObject: false });
        // permission / translation: the `objects` record's keys; a non-record states nothing.
        expect(read('permission', { objects: [{ lead: {} }] })).toEqual(none);
        // [#42067] permission_extension: its own `objects` keys; the set it names is not read.
        expect(read('permission_extension', { extend: 'lead_editor' })).toEqual(none);
        expect(read('permission_extension', { extend: 'lead_editor', objects: { account: {}, '*': {} } }))
            .toEqual({ objects: ['account'], everyObject: true });
        expect(read('translation', { objects: { '*': { label: 'x' } } })).toEqual({ objects: ['*'], everyObject: false });
        // analytics_cube: a bare-name base only.
        expect(read('analytics_cube', { sql: 'lead l' })).toEqual(none);
        expect(read('analytics_cube', {})).toEqual(none);
    });

    it('control: a fork type still answers every item, and ?id= is still refused on the eight', async () => {
        expect((await list('report', { object: 'lead' })).names).toEqual(STORE.report.map((i) => i.name));
        for (const type of Object.keys(META_LIST_OBJECT_STATEMENTS).filter((t) => t !== 'app')) {
            const answer = await list(type, { id: STORE[type][0].name });
            expect({ status: answer.status, code: answer.code, storeRead: answer.storeRead }, type)
                .toEqual({ status: 400, code: 'VALIDATION_ERROR', storeRead: false });
        }
    });
});

describe('[#40385] an action\'s placeholder owner (`global`, `*`) is no object, as the platform\'s other owner readers read it', () => {
    it('metaListItemObject reads `global` and `*` as no object, and the first owner an action states decides', () => {
        expect(metaListItemObject('action', { objectName: 'global' })).toBeUndefined();
        expect(metaListItemObject('action', { objectName: '*' })).toBeUndefined();
        expect(metaListItemObject('action', { object: 'global' })).toBeUndefined();
        expect(metaListItemObject('action', { object: '*' })).toBeUndefined();
        // As `actionObjectOf` / `boundObjectOf` read it: a placeholder `objectName` does not fall through to `object`.
        expect(metaListItemObject('action', { objectName: 'global', object: 'lead' })).toBeUndefined();
        // Only the action's owner is a placeholder: another type's `object` is read verbatim.
        expect(metaListItemObject('webhook', { object: 'global' })).toBe('global');
    });

    it('GET /meta/action?object=global and ?object=* answer the empty list; the placeholder actions stay in the unfiltered list', async () => {
        for (const object of ['global', '*']) {
            const answer = await list('action', { object });
            expect({ status: answer.status, names: answer.names }, object).toEqual({ status: 200, names: [] });
        }
        expect((await list('action')).names).toEqual(expect.arrayContaining(['global_search', 'legacy_help', 'global_help']));
        // control: a real object's list is unchanged.
        expect((await list('action', { object: 'lead' })).names).toEqual(['convert', 'qualify']);
    });
});
