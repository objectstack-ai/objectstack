// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Test scaffolding for the permission-set adjustment door
 * (`PUT /security/permission-sets/:name/adjustment`, ADR-0168 D3.3): one rig
 * every `permission-set-adjustment*.test.ts` boots.
 *
 * A REAL store and protocol, the rig of `object-default-visibility.test.ts`:
 * better-sqlite3 `:memory:` behind the real `ObjectQL` engine, the real
 * `sys_metadata*` objects, a real `ObjectStackProtocolImplementation` over its
 * `SchemaRegistry`, the real security catalog reader bound to the engine (the
 * one the security plugin binds), and the real `HttpDispatcher`. Two code
 * apps are registered through `registerApp`: a CRM shaped like
 * `examples/app-crm` and a showcase shaped like `examples/app-showcase`
 * (S39's portal set, S37's delegated scope). Their pairs are installed
 * through the protocol's package door. `sys_member` / `sys_user_position`
 * are two-column stand-ins, enough for the external-member reading.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadata, SysMetadataHistoryObject, SysMetadataAuditObject } from '@objectstack/platform-objects/metadata';
import { SysMetadataCommitObject } from '@objectstack/metadata-core';
import { bindSecurityCatalogReader, createSecurityCatalogReader } from '@objectstack/core';
import { HttpDispatcher, type HttpProtocolContext } from '../../http-dispatcher.js';

export const TEST_PACKAGE_ID = 'objectstack-test';
export const CRM = 'com.example.crm';
export const CRM_PAIR = `${CRM}.custom`;
export const SHOWCASE = 'com.example.showcase';
export const SHOWCASE_PAIR = `${SHOWCASE}.custom`;
export const TYPE = 'permission_extension';
export const SALES_USER = 'crm_sales_user';
export const ORG = 'org_acme';

const text = (name: string) => ({ name, label: name, type: 'text' as const });

/** `crm_sales_user` as `examples/app-crm` ships it (two objects of it). */
export const SALES_USER_OBJECTS = {
    crm_account: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false, allowExport: true },
    crm_lead: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false, allowExport: true },
};

/** The edited content of `crm_sales_user` equal to the app's: what the editor sends back unchanged. */
export const salesUserAsShipped = (): { objects: Record<string, Record<string, unknown>> } =>
    ({ objects: JSON.parse(JSON.stringify(SALES_USER_OBJECTS)) });

const crmManifest = () => ({
    id: CRM, name: 'crm', version: '4.0.0', type: 'app', namespace: 'crm',
    objects: ['crm_account', 'crm_lead', 'crm_case'].map((name) => ({ name, label: name, fields: { name: text('name') } })),
    permissions: [
        { name: SALES_USER, label: 'CRM Sales User', objects: SALES_USER_OBJECTS },
        // S38: the name a public form requests (`isGuestDoorRequestedPermissionSet`).
        { name: 'guest_portal', label: 'Guest (Public Forms)', objects: { crm_lead: { allowRead: false, allowCreate: true } } },
        // Bound to the `everyone` audience below.
        { name: 'crm_member', label: 'CRM Member', objects: { crm_case: { allowRead: true } } },
        // A set that ships the `'*'` entry: adjusting it is allowed, adding one elsewhere is not.
        { name: 'crm_reader', label: 'CRM Reader', objects: { '*': { allowRead: true, allowExport: true } } },
    ],
    positions: [
        { name: 'crm_sales_rep', label: 'Sales Rep', permissionSets: [SALES_USER] },
    ],
});

const showcaseManifest = () => ({
    id: SHOWCASE, name: 'showcase', version: '2.1.0', type: 'app', namespace: 'showcase',
    objects: ['showcase_project', 'showcase_announcement', 'showcase_inquiry'].map((name) => ({ name, label: name, fields: { name: text('name') } })),
    permissions: [
        { name: 'showcase_guest_portal', label: 'Showcase Guest Portal', objects: { showcase_announcement: { allowRead: true }, showcase_inquiry: { allowCreate: true } } },
        { name: 'showcase_manager', label: 'Manager', objects: { showcase_project: { allowRead: true, allowEdit: true } } },
        {
            name: 'showcase_field_ops_delegate', label: 'Field Ops Delegate Admin',
            objects: { sys_user_position: { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
            adminScope: { businessUnit: 'Field Operations', includeSubtree: true, manageAssignments: true, assignablePermissionSets: ['showcase_manager'] },
        },
    ],
    positions: [
        { name: 'showcase_client_portal_user', label: 'Client Portal User', permissionSets: ['showcase_guest_portal'] },
    ],
});

/** The two tables the external-member reading asks, as narrow stand-ins. */
const memberObject = {
    name: 'sys_member', label: 'Member',
    fields: { user_id: text('user_id'), organization_id: text('organization_id'), role: text('role') },
};
const userPositionObject = {
    name: 'sys_user_position', label: 'User Position',
    fields: { user_id: text('user_id'), organization_id: text('organization_id'), position: text('position') },
};

export const ADMIN = (userId = 'usr_zhangwei'): HttpProtocolContext => ({
    request: {},
    environmentId: 'platform',
    executionContext: { userId, isSystem: false, systemPermissions: ['manage_metadata'], tenantId: ORG },
} as unknown as HttpProtocolContext);

/** S37: a delegated administrator — a scope over assignments, no `manage_metadata`. */
export const DELEGATE = (): HttpProtocolContext => ({
    request: {},
    environmentId: 'platform',
    executionContext: { userId: 'usr_delegate', isSystem: false, systemPermissions: [], tenantId: ORG, permissions: ['showcase_field_ops_delegate'] },
} as unknown as HttpProtocolContext);

let home: string | undefined;
let priorHome: string | undefined;
const liveEngines: ObjectQL[] = [];

/** `beforeAll`: an `OS_HOME` of the suite's own. */
export function useRigHome(): void {
    priorHome = process.env.OS_HOME;
    home = mkdtempSync(join(tmpdir(), 'os-permission-set-adjustment-'));
    process.env.OS_HOME = home;
}
/** `afterAll`. */
export function dropRigHome(): void {
    if (priorHome === undefined) delete process.env.OS_HOME;
    else process.env.OS_HOME = priorHome;
    if (home) rmSync(home, { recursive: true, force: true });
}
/** `afterEach`. */
export async function destroyRigs(): Promise<void> {
    while (liveEngines.length) {
        try { await liveEngines.pop()?.destroy(); } catch { /* noop */ }
    }
}

/** A CRM set that ships a hierarchy depth (ADR-0057 D1), registered only when a suite asks for it. */
export const TERRITORY_REP = 'crm_territory_rep';
export const TERRITORY_REP_OBJECTS = {
    crm_account: { allowRead: true, allowEdit: true, readScope: 'unit', writeScope: 'own' },
};

/** The stand-in a suite registers under `hierarchy-scope-resolver`: present is all the predicate asks. */
export const STAND_IN_HIERARCHY_RESOLVER = Object.freeze({ resolve: async () => ({ ownerIds: [] as string[] }) });

/**
 * `hierarchyResolver`: register {@link STAND_IN_HIERARCHY_RESOLVER} under
 * `hierarchy-scope-resolver` on the protocol's service registry (the
 * enterprise capability's mount). `territorySet`: the CRM app also ships
 * {@link TERRITORY_REP}. `filename`: the database file, so that two rigs are two
 * servers over one store; omitted, a store of the rig's own.
 */
export async function bootAdjustmentRig(options: { pairs?: boolean; hierarchyResolver?: boolean; territorySet?: boolean; filename?: string } = {}) {
    const engine = new ObjectQL();
    liveEngines.push(engine);
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: options.filename ?? ':memory:' }, useNullAsDefault: true }), true);
    await engine.init();
    for (const o of [SysMetadata, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject, memberObject, userPositionObject]) {
        engine.registry.registerObject(o as any, TEST_PACKAGE_ID);
    }
    (engine.registry as unknown as { logLevel: string }).logLevel = 'silent';
    const crm = crmManifest();
    if (options.territorySet) crm.permissions.push({ name: TERRITORY_REP, label: 'CRM Territory Rep', objects: TERRITORY_REP_OBJECTS } as any);
    engine.registerApp(crm as any);
    engine.registerApp(showcaseManifest() as any);
    // The `everyone` audience anchor, granting `crm_member` (as an accepted suggestion would).
    engine.registry.registerItem('position', { name: 'everyone', label: 'Everyone', permissionSets: ['crm_member'], _packageId: CRM }, 'name', CRM);
    await engine.syncSchemas();
    bindSecurityCatalogReader(engine, createSecurityCatalogReader({
        registry: engine.registry as any,
        metadata: { get: () => undefined, list: () => [] },
    }));
    const services = new Map<string, unknown>(options.hierarchyResolver ? [['hierarchy-scope-resolver', STAND_IN_HIERARCHY_RESOLVER]] : []);
    const protocol = new ObjectStackProtocolImplementation(engine as any, () => services);
    const p = protocol as any;
    if (options.pairs !== false) {
        for (const [base, ns] of [[CRM, 'crm_custom'], [SHOWCASE, 'showcase_custom']] as const) {
            await p.installPackage({
                manifest: { id: `${base}.custom`, name: ns.replace('_', '-'), version: '0.1.0', type: 'app', namespace: ns, dependencies: { [base]: '*' } },
            });
        }
    }
    const named: Record<string, unknown> = { protocol, objectql: engine };
    const get = (name: string) => named[name] ?? null;
    const kernel: any = { context: { getService: get }, getService: get, getServiceAsync: async (name: string) => get(name) };
    const dispatcher = new HttpDispatcher(kernel);
    /** `PUT /security/permission-sets/:name/adjustment`. */
    const put = (name: string, body: unknown, ctx: HttpProtocolContext = ADMIN(), query: Record<string, unknown> = {}) =>
        dispatcher.handleSecurity(`/permission-sets/${name}/adjustment`, 'PUT', body, query, ctx);
    const sys = { isSystem: true };
    /** The stored `permission_extension` rows. */
    const rows = async () => ((await engine.find('sys_metadata', { where: { type: TYPE }, context: sys })) ?? [])
        .map((r: any) => ({
            name: r.name, package_id: r.package_id ?? null, state: r.state,
            body: typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata,
        }));
    /** The history versions of the rows, oldest first. */
    const history = async () => ((await engine.find('sys_metadata_history', { where: { type: TYPE }, context: sys })) ?? [])
        .map((r: any) => ({
            name: r.name, version: r.version, operation_type: r.operation_type,
            recorded_by: r.recorded_by ?? null, change_note: r.change_note ?? null, package_id: r.package_id ?? null,
            metadata: typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata ?? null,
        }))
        .sort((a: any, b: any) => a.version - b.version);
    /** The set the catalog serves. */
    const served = async (name: string, packageId?: string) => {
        const reader = createSecurityCatalogReader({ registry: engine.registry as any, metadata: { get: () => undefined, list: () => [] } });
        const answer = packageId === undefined
            ? await reader.resolve('permission', name)
            : (await reader.list('permission')).find((e) => e.name === name && e.packageId === packageId);
        return answer?.definition as Record<string, any> | undefined;
    };
    const insert = (object: string, row: Record<string, unknown>) => engine.insert(object, row, { context: sys } as any);
    return { engine, protocol: p, dispatcher, put, rows, history, served, insert };
}
