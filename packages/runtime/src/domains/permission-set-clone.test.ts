// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0126 §7.1] The permission-set clone door,
// `POST /security/permission-sets/:name/clone`, body `{ name, label }`.
//
// What is pinned, and why each half:
//
//   - the AUTHORITY is the metadata door's own (`manage_metadata`), asked
//     before anything else, and a refusal saves nothing;
//   - the SOURCE comes from the security catalog, never from a
//     `sys_permission_set` row: the engine double here holds NO rows and throws
//     on every data read, so a door that reached for a row would fail loudly;
//   - the COPY is the whole definition minus the one server-declared list —
//     asserted against the same constant the door applies, so no facet can be
//     dropped by omission and no dropped key can ride across;
//   - every refusal answers in the ADR-0112 envelope (status + code) and saves
//     nothing;
//   - [ADR-0146 D3/D6] WHERE the copy lands: a packaged source with no target
//     lands in `<X>.custom` through the ensure door, bound by the save's own
//     `packageId` and never a body key; a source in a writable package lands
//     there; a given target is judged by the shared new-similar check; an
//     environment-authored source is unchanged.

// Pays `@objectstack/metadata`'s first load at collection, never inside a clocked case.
import '@objectstack/metadata';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { BUILTIN_OPERATION_MESSAGES } from '@objectstack/spec/system';
import { MULTI_REPLICA_PACKAGE_CHANGE_REFUSED } from '@objectstack/service-cluster';
import { installedManifestsOf, pairOf } from '@objectstack/metadata-core';
import { ORGANIZATION_CUSTOMIZATION_NAMESPACE, ORGANIZATION_CUSTOMIZATION_PACKAGE_ID } from '@objectstack/spec/kernel';

import { HttpDispatcher } from '../http-dispatcher.js';
import type { HttpProtocolContext } from '../http-dispatcher.js';
import { bindTestSecurityCatalog, type TestSecurityCatalog } from '../security/security-catalog.testkit.js';
import {
    PERMISSION_SET_CLONE_DROPPED_KEYS,
    PERMISSION_SET_CLONE_MUTATED_FIELDS,
    PERMISSION_SET_CLONE_NOTICE,
    clonePermissionSetDefinition,
    PERMISSION_SET_CLONE_NOTICE_CODES,
    permissionSetCloneNotice,
    permissionSetCloneNoticeCode,
    permissionSetObjectNames,
} from './permission-set-clone.js';

/** A packaged set carrying every facet AND every key the server drops. */
const PACKAGED = {
    name: 'crm_sales_rep',
    label: 'Sales Rep',
    description: 'Packaged sales access',
    objects: { account: { allowRead: true, allowEdit: true } },
    fields: { 'account.revenue': { readable: true, editable: false } },
    systemPermissions: ['export_reports'],
    tabPermissions: { app_crm: 'visible' },
    rowLevelSecurity: [{ name: 'own_accounts', object: 'account', operation: 'select', using: 'owner_id == current_user.id' }],
    adminScope: { businessUnit: 'east', manageAssignments: true },
    isDefault: true,
    packageId: 'crm',
    managedBy: 'package',
    protection: { lock: 'full' },
    _packageId: 'crm',
    _packageVersion: '1.2.0',
    _provenance: 'package',
    _lock: 'full',
};
const ENV_SET = { name: 'env_reader', label: 'Env Reader', objects: { account: { allowRead: true } } };
/** A set already in a WRITABLE package (a base the customer owns). */
const OWNED_SET = { name: 'own_reader', label: 'Own Reader', objects: { account: { allowRead: true } }, _packageId: 'com.acme.base' };

/** An environment-authored set that grants on a platform object only. */
const SYS_ONLY_SET = { name: 'sys_only', label: 'Sys Only', objects: { sys_user: { allowRead: true } } };

/** A set `crm` ships that grants on a platform object only: its package is the one thing out of an island's reach. */
const CRM_SYS_SET = { name: 'crm_user_reader', label: 'CRM User Reader', objects: { sys_user: { allowRead: true } }, _packageId: 'crm' };

/** [#29594] A set the platform's kernel ships (scope `system`): the commonest lock-and-clone source. */
const KERNEL = 'com.objectstack.plugin-security';
const KERNEL_SET = { name: 'member_default', label: 'Member', objects: { account: { allowRead: true } }, _packageId: KERNEL, _lock: 'full' };
const CATALOG: TestSecurityCatalog = { permissions: [PACKAGED, ENV_SET, OWNED_SET, SYS_ONLY_SET, CRM_SYS_SET, KERNEL_SET] };

/**
 * The package registry the door reads: `crm` is a booted CODE package
 * (read-only, it owns `account`), `crm.custom` its pair once ensured,
 * `com.acme.base` a writable base, `com.acme.ext` a writable package that
 * declares `crm`, `com.acme.island` a writable package that declares nothing,
 * `com.vendor.app` an installed read-only app (`scope: 'cloud'`).
 */
const PACKAGES: Record<string, { manifest: Record<string, unknown> }> = {
    crm: { manifest: { id: 'crm', namespace: 'crm', version: '1.2.0' } },
    'com.acme.base': { manifest: { id: 'com.acme.base' } },
    'com.acme.ext': { manifest: { id: 'com.acme.ext', dependencies: { crm: '^1' } } },
    'com.acme.island': { manifest: { id: 'com.acme.island' } },
    'com.vendor.app': { manifest: { id: 'com.vendor.app', scope: 'cloud' } },
    [KERNEL]: { manifest: { id: KERNEL, namespace: 'sys', version: '18.3.0', scope: 'system' } },
};

interface Saved { type: string; name: string; item: Record<string, unknown>; parentVersion?: string | null; createOnly?: boolean; packageId?: string; inheritedGrantObjects?: readonly string[] }

interface BootOptions {
    unbound?: boolean;
    noProtocol?: boolean;
    saveError?: Error;
    catalogError?: Error;
    /** The `tenancy` service's posture; absent ⇒ no `tenancy` service (the `single` shape). */
    posture?: 'single' | 'isolated' | 'group';
    /** What the ensure door throws, when it refuses. */
    ensureError?: Error;
    /** The protocol has no `ensureCustomizationPackage`. */
    noEnsure?: boolean;
    /** The composed `cluster` service's driver; absent ⇒ no `cluster` service. */
    clusterDriver?: string;
    /**
     * [cloud#3814 D1] Adds an installed App (`com.acme.suite`) and a read-only
     * member of it (`com.acme.suite-crm`) shipping {@link SUITE_SET}: the
     * member's pair is its App's, `com.acme.suite.custom` (ruling 6691022506).
     * `legacyMemberPair` also installs the per-package pair an earlier version
     * created for the member, `com.acme.suite-crm.custom`.
     */
    appMember?: boolean;
    legacyMemberPair?: boolean;
    /**
     * [#40333] Installs a package under the organization customization
     * package's id: `'installed'` with its own namespace (the package the
     * ensure door writes), `'impostor'` with another namespace (an author's
     * package that only shares the id).
     */
    organizationCustomization?: 'installed' | 'impostor';
}

/** [#40333] A set already in the organization customization package, granting on `account` (an object `crm` owns). */
const ORG_SET = { name: 'org_sales_reader', label: 'Org Sales Reader', objects: { account: { allowRead: true } }, _packageId: ORGANIZATION_CUSTOMIZATION_PACKAGE_ID };

/** [cloud#3814 D1] A set a read-only member of an installed App ships. */
const SUITE_APP = 'com.acme.suite';
const SUITE_MEMBER = 'com.acme.suite-crm';
const SUITE_SET = { name: 'suite_reader', label: 'Suite Reader', objects: { sys_user: { allowRead: true } }, _packageId: SUITE_MEMBER };
/** A set the member ships that grants on an object the MEMBER owns (`suite_lead`), not the App. */
const SUITE_LEAD_SET = { name: 'suite_lead_reader', label: 'Suite Lead Reader', objects: { suite_lead: { allowRead: true } }, _packageId: SUITE_MEMBER };
/** A writable package that declares the App but not the member: not the member's pair, outside its closure. */
const SUITE_EXT = 'com.acme.suite-ext';

function boot(opts: BootOptions = {}) {
    // ZERO `sys_permission_set` rows: every data read throws, so the door
    // passing proves it reads no row.
    const packages: Record<string, { manifest: Record<string, unknown> }> = structuredClone(PACKAGES);
    if (opts.organizationCustomization) {
        packages[ORGANIZATION_CUSTOMIZATION_PACKAGE_ID] = { manifest: {
            id: ORGANIZATION_CUSTOMIZATION_PACKAGE_ID,
            namespace: opts.organizationCustomization === 'installed' ? ORGANIZATION_CUSTOMIZATION_NAMESPACE : 'acme_org',
            version: '0.1.0',
        } };
    }
    if (opts.appMember) {
        packages[SUITE_APP] = { manifest: { id: SUITE_APP, type: 'app', namespace: 'suite', version: '2.0.0' } };
        packages[SUITE_MEMBER] = { manifest: { id: SUITE_MEMBER, type: 'module', namespace: 'suitecrm', version: '2.0.0', dependencies: { [SUITE_APP]: '^2' } } };
        packages[SUITE_EXT] = { manifest: { id: SUITE_EXT, type: 'module', namespace: 'suiteext', version: '1.0.0', dependencies: { [SUITE_APP]: '^2' } } };
        if (opts.legacyMemberPair) {
            packages[`${SUITE_MEMBER}.custom`] = { manifest: { id: `${SUITE_MEMBER}.custom`, namespace: 'suitecrm_custom', dependencies: { [SUITE_MEMBER]: '^2' } } };
        }
    }
    const engine: any = {
        manifests: new Set(opts.appMember ? ['crm', SUITE_APP, SUITE_MEMBER] : ['crm']),
        registry: {
            getPackage: (id: string) => packages[id],
            // Read by the save gate's closure (`packageDependencyClosure`),
            // which widens an App's pair by the App's members.
            getAllPackages: () => Object.values(packages),
            getObject: (name: string) => (name === 'account' ? { name: 'account' } : name === 'sys_user' ? { name: 'sys_user' } : name === 'suite_lead' && opts.appMember ? { name: 'suite_lead' } : undefined),
            getObjectOwner: (name: string) => (name === 'account' ? { packageId: 'crm' } : name === 'sys_user' ? { packageId: 'com.objectstack.platform' } : name === 'suite_lead' && opts.appMember ? { packageId: SUITE_MEMBER } : undefined),
        },
        find: async (object: string) => { throw new Error(`the clone door read a ${object} row`); },
    };
    if (opts.catalogError) {
        bindTestSecurityCatalog(engine, () => { throw opts.catalogError; });
    } else if (!opts.unbound) {
        const permissions = [
            ...(CATALOG.permissions ?? []),
            ...(opts.appMember ? [SUITE_SET, SUITE_LEAD_SET] : []),
            ...(opts.organizationCustomization ? [ORG_SET] : []),
        ];
        bindTestSecurityCatalog(engine, opts.appMember || opts.organizationCustomization ? { permissions } : CATALOG);
    }
    const saves: Saved[] = [];
    const ensures: string[] = [];
    // The ensure door's contract, modeled: the pair `<base>.custom`, created
    // (and registered as a writable package depending on the base) when
    // absent, returned unchanged when present.
    const protocol: Record<string, unknown> = {
        async saveMetaItem(request: Saved) {
            if (opts.saveError) throw opts.saveError;
            saves.push(structuredClone(request));
            return { success: true };
        },
    };
    if (!opts.noEnsure) {
        protocol.ensureCustomizationPackage = async ({ basePackageId }: { basePackageId: string }) => {
            ensures.push(basePackageId);
            if (opts.ensureError) throw opts.ensureError;
            // The pair is the base's App's, as the real door derives it.
            const derived = pairOf(basePackageId, installedManifestsOf(engine.registry));
            const pairId = derived.ok ? derived.value : `${basePackageId}.custom`;
            const created = packages[pairId] === undefined;
            // The pair declares the base's App — the base itself unless it is
            // a member of one — as the real door writes it.
            const app = pairId.slice(0, -'.custom'.length);
            if (created) packages[pairId] = { manifest: { id: pairId, dependencies: { [app]: '^1' } } };
            return { basePackageId, packageId: pairId, namespace: 'crm_custom', dependencyRange: '^1', created, writable: true };
        };
    }
    const services: Record<string, unknown> = { objectql: engine, data: engine };
    if (!opts.noProtocol) services.protocol = protocol;
    if (opts.posture) services.tenancy = { posture: opts.posture };
    if (opts.clusterDriver !== undefined) services.cluster = { driver: opts.clusterDriver };
    const resolve = (name: string): unknown => services[name] ?? null;
    const kernel = {
        getService: resolve,
        getServiceAsync: async (name: string) => resolve(name),
        context: { getService: resolve },
    };
    return { dispatcher: new HttpDispatcher(kernel as never), saves, ensures };
}

const ctx = (executionContext: Record<string, unknown>): HttpProtocolContext =>
    ({ request: {}, environmentId: 'platform', executionContext } as unknown as HttpProtocolContext);
const HOLDER = () => ctx({ userId: 'u_admin', positions: [], systemPermissions: ['manage_metadata'] });
const NON_HOLDER = () => ctx({ userId: 'u_member', positions: ['org_member'], systemPermissions: [] });
const ANONYMOUS = () => ctx({ positions: [], systemPermissions: [] });

const statusOf = (r: any): unknown => r?.response?.status;
const codeOf = (r: any): unknown => r?.response?.body?.error?.code;

const clone = (h: ReturnType<typeof boot>, c: HttpProtocolContext, source: string, body: unknown) =>
    h.dispatcher.handleSecurity(`/permission-sets/${source}/clone`, 'POST', body, {}, c);

describe('the permission-set clone door — success', () => {
    it('copies the whole definition under the new name, drops the declared keys, and saves create-only in the source package\'s pair', async () => {
        const h = boot();

        const res = await clone(h, HOLDER(), PACKAGED.name, { name: 'my_sales_rep', label: 'My Sales Rep' });

        expect(statusOf(res)).toBe(200);
        expect(h.saves).toHaveLength(1);
        const [save] = h.saves;
        expect(save.type).toBe('permission');
        expect(save.name).toBe('my_sales_rep');
        // Create-only: a row written under the name in between is refused.
        expect(save.parentVersion).toBeNull();
        // [#40125] and states it is a create, so a pending draft of the name refuses it too.
        expect(save.createOnly).toBe(true);
        // [ADR-0146 D3/D6] No organization; the package is the SAVE's — the
        // read-only source's pair, ensured through the ensure door.
        expect(Object.keys(save).sort()).toEqual(['createOnly', 'inheritedGrantObjects', 'item', 'name', 'packageId', 'parentVersion', 'type']);
        expect(save.packageId).toBe('crm.custom');
        // [#30255] The copy's grant keys are the source's, and the save is told
        // so: its unknown-grant refusal does not judge them as this write's.
        expect(save.inheritedGrantObjects).toEqual(Object.keys(PACKAGED.objects));
        expect(h.ensures).toEqual(['crm']);

        // Whole-definition copy: the source minus the declared keys, the two
        // mutated fields set. Deep equality, so a dropped facet fails here.
        const expected: Record<string, unknown> = structuredClone(PACKAGED);
        for (const key of PERMISSION_SET_CLONE_DROPPED_KEYS) delete expected[key];
        expected.name = 'my_sales_rep';
        expected.label = 'My Sales Rep';
        expect(save.item).toEqual(expected);
        for (const key of ['adminScope', 'isDefault', 'packageId', 'managedBy', 'protection', '_packageId', '_lock', '_provenance']) {
            expect(save.item, key).not.toHaveProperty(key);
        }

        // ⛔ No ancestry in the answer; the landing package is named.
        const data = (res as any).response.body.data;
        expect(data).toEqual({
            permissionSet: save.item,
            package: 'crm.custom',
            notice: permissionSetCloneNotice({ packageId: 'crm.custom', created: true }),
            noticeCode: 'PERMISSION_SET_CLONE_IN_CREATED_PACKAGE',
        });
        expect(data.notice).toContain("'crm.custom'");
        expect(data.notice.endsWith(PERMISSION_SET_CLONE_NOTICE)).toBe(true);
        expect(JSON.stringify(data.permissionSet)).not.toContain(PACKAGED.name);
    });

    it('a second copy of the same packaged source reuses the pair the first created', async () => {
        const h = boot();

        await clone(h, HOLDER(), PACKAGED.name, { name: 'first_copy', label: 'First' });
        const second = await clone(h, HOLDER(), PACKAGED.name, { name: 'second_copy', label: 'Second' });

        expect(statusOf(second)).toBe(200);
        expect(h.saves.map((s) => s.packageId)).toEqual(['crm.custom', 'crm.custom']);
        expect((second as any).response.body.data.notice).toBe(permissionSetCloneNotice({ packageId: 'crm.custom', created: false }));
        // [#29727] Reused, not created: the in-package code, not the created one.
        expect((second as any).response.body.data.noticeCode).toBe('PERMISSION_SET_CLONE_IN_PACKAGE');
    });

    // [#38174] The two cases below pin what the door ASKS the save for (no
    // package, no ensure) against a mocked save that accepts it. The real save
    // refuses a package-less create (ADR-0070 D1), pinned in the [#38174]
    // describe below, so neither copy lands environment-wide any more.
    it('CONTROL — an environment-authored set asks the save for no package and no ensure', async () => {
        const h = boot();

        const res = await clone(h, HOLDER(), ENV_SET.name, { name: 'env_reader_copy', label: 'Env Reader Copy' });

        expect(statusOf(res)).toBe(200);
        expect(h.saves[0].item).toEqual({ ...ENV_SET, name: 'env_reader_copy', label: 'Env Reader Copy' });
        expect(Object.keys(h.saves[0]).sort()).toEqual(['createOnly', 'inheritedGrantObjects', 'item', 'name', 'parentVersion', 'type']);
        expect(h.saves[0].inheritedGrantObjects).toEqual(Object.keys(ENV_SET.objects));
        expect(h.ensures).toEqual([]);
    });

    it('[#29594] a set a kernel package ships asks the save for no package, with no ensure: the kernel has no pair', async () => {
        const h = boot();

        const res = await clone(h, HOLDER(), KERNEL_SET.name, { name: 'my_member', label: 'My Member' });

        expect(statusOf(res)).toBe(200);
        expect(h.ensures).toEqual([]);
        expect(h.saves[0]).not.toHaveProperty('packageId');
        expect(h.saves[0].item).toEqual({ name: 'my_member', label: 'My Member', objects: KERNEL_SET.objects });
    });

    it('a set already in a writable package copies into that package, with no ensure', async () => {
        const h = boot();

        const res = await clone(h, HOLDER(), OWNED_SET.name, { name: 'own_reader_copy', label: 'Own Reader Copy' });

        expect(statusOf(res)).toBe(200);
        expect(h.saves[0].packageId).toBe('com.acme.base');
        expect(h.saves[0].item).not.toHaveProperty('_packageId');
        expect(h.ensures).toEqual([]);
        // [#29727] The in-package variant's code.
        expect((res as any).response.body.data.noticeCode).toBe('PERMISSION_SET_CLONE_IN_PACKAGE');
    });

    it('a given writable target that reaches the set lands there, with no ensure', async () => {
        const h = boot();

        const res = await clone(h, HOLDER(), PACKAGED.name, { name: 'ext_copy', label: 'Ext Copy', package: 'com.acme.ext' });

        expect(statusOf(res)).toBe(200);
        expect(h.saves[0].packageId).toBe('com.acme.ext');
        expect(h.saves[0].item).not.toHaveProperty('packageId');
        expect((res as any).response.body.data.package).toBe('com.acme.ext');
        expect(h.ensures).toEqual([]);
    });

    it('an environment-authored set given a target lands there when the target reaches its objects', async () => {
        const h = boot();

        const res = await clone(h, HOLDER(), ENV_SET.name, { name: 'env_in_ext', label: 'X', package: 'com.acme.ext' });

        expect(statusOf(res)).toBe(200);
        expect(h.saves[0].packageId).toBe('com.acme.ext');
    });

    it('names every object a set grants on: objects, fields and row-level rules', () => {
        expect(permissionSetObjectNames(PACKAGED).sort()).toEqual(['account']);
        expect(permissionSetObjectNames({
            objects: { a: {} }, fields: { 'b.x': {}, 'a.y': {} }, rowLevelSecurity: [{ object: 'c' }, { object: '' }, null],
        }).sort()).toEqual(['a', 'b', 'c']);
        expect(permissionSetObjectNames({})).toEqual([]);
    });

    it('the copy shares no object with the catalog definition it was read from', () => {
        const copy = clonePermissionSetDefinition(PACKAGED, { name: 'x_copy', label: 'X' });
        (copy.objects as any).account.allowDelete = true;

        expect((PACKAGED.objects.account as Record<string, unknown>).allowDelete).toBeUndefined();
    });

    it('declares the mutation set and the dropped list once', () => {
        expect(PERMISSION_SET_CLONE_MUTATED_FIELDS).toEqual(['name', 'label']);
        for (const key of ['adminScope', 'isDefault', 'packageId', 'managedBy', 'protection', '_packageId', '_lock']) {
            expect(PERMISSION_SET_CLONE_DROPPED_KEYS).toContain(key);
        }
        // The copied facets are never on the list.
        for (const key of ['objects', 'fields', 'systemPermissions', 'tabPermissions', 'rowLevelSecurity', 'description']) {
            expect(PERMISSION_SET_CLONE_DROPPED_KEYS).not.toContain(key);
        }
    });
});

describe('the permission-set clone door — authority', () => {
    it('REFUSES a caller without `manage_metadata` 403 before any lookup, and saves nothing', async () => {
        const h = boot();

        // An unknown source and an invalid body: a 403 here proves the gate runs first.
        const res = await clone(h, NON_HOLDER(), 'no_such_set', { nope: true });

        expect(statusOf(res)).toBe(403);
        expect(codeOf(res)).toBe('PERMISSION_DENIED');
        expect((res as any).response.body.error.message).toContain('manage_metadata');
        expect(h.saves).toEqual([]);
    });

    it('REFUSES an anonymous caller 401 at the domain floor', async () => {
        const h = boot();

        const res = await clone(h, ANONYMOUS(), PACKAGED.name, { name: 'a_copy', label: 'A' });

        expect(statusOf(res)).toBe(401);
        expect(h.saves).toEqual([]);
    });

    it('admits engine self-invocation (`isSystem`)', async () => {
        const h = boot();

        const res = await clone(h, ctx({ isSystem: true, positions: [], systemPermissions: [] }), PACKAGED.name, { name: 'sys_copy', label: 'S' });

        expect(statusOf(res)).toBe(200);
    });
});

describe('[#29727] the clone notice is named by one stable code per landing', () => {
    // CONTROL: the sentences (the fourth since #29594), spelled out as they were served before the
    // codes arrived, so a change to `notice` while adding a code reds here.
    const TAIL =
        'The copy is a new permission set authored in this system, with no link to the set it was copied '
        + 'from: changes to that set do not reach it. Not copied: delegated-admin scope (`adminScope`) and the '
        + 'everyone-baseline suggestion (`isDefault`) \u2014 grant either deliberately on the copy if it needs one. '
        + 'The copy is held by nobody yet: add it to a position, or assign it to users.';
    const VARIANTS = [
        {
            landing: { packageId: null, created: false },
            code: 'PERMISSION_SET_CLONE_ENVIRONMENT_WIDE',
            notice: 'The copy was saved environment-wide, in no package, as the set it was copied from is. ' + TAIL,
        },
        {
            landing: { packageId: null, created: false, kernelSource: 'com.objectstack.plugin-security' },
            code: 'PERMISSION_SET_CLONE_ENVIRONMENT_WIDE_KERNEL_SOURCE',
            notice: "The copy was saved environment-wide, in no package: the set it was copied from is shipped by kernel "
                + "package 'com.objectstack.plugin-security', which has no paired customization package in this version. "
                + 'Name a writable package with `package` to keep the copy in it instead. ' + TAIL,
        },
        {
            landing: { packageId: 'com.acme.base', created: false },
            code: 'PERMISSION_SET_CLONE_IN_PACKAGE',
            notice: "The copy was saved in package 'com.acme.base', beside the original rather than in place of it, "
                + 'and travels with that package. ' + TAIL,
        },
        {
            landing: { packageId: 'crm.custom', created: true },
            code: 'PERMISSION_SET_CLONE_IN_CREATED_PACKAGE',
            notice: "The copy was saved in package 'crm.custom', created for it to hold your changes to the package "
                + 'the set came from, beside the original rather than in place of it, and travels with that package. ' + TAIL,
        },
    ] as const;

    it.each(VARIANTS)('$code names its sentence, and the sentence is byte-identical', ({ landing, code, notice }) => {
        expect(permissionSetCloneNoticeCode(landing)).toBe(code);
        expect(permissionSetCloneNotice(landing)).toBe(notice);
    });

    it('the four codes are distinct and the table holds exactly them', () => {
        expect(Object.values(PERMISSION_SET_CLONE_NOTICE_CODES).sort()).toEqual(VARIANTS.map((v) => v.code).sort());
        expect(new Set(VARIANTS.map((v) => permissionSetCloneNotice(v.landing))).size).toBe(4);
    });
});

describe('the permission-set clone door — refusals', () => {
    const refusal = async (opts: BootOptions, source: string, body: unknown, status: number, code: string) => {
        const h = boot(opts);
        const res = await clone(h, HOLDER(), source, body);
        expect(statusOf(res), JSON.stringify((res as any)?.response?.body)).toBe(status);
        expect(codeOf(res)).toBe(code);
        expect(h.saves).toEqual([]);
        return res;
    };

    it('an unknown source is 404', async () => {
        await refusal({}, 'no_such_set', { name: 'x_copy', label: 'X' }, 404, 'RESOURCE_NOT_FOUND');
    });

    it('a target name the catalog holds is 409 — another set\'s name, and the source\'s own', async () => {
        await refusal({}, PACKAGED.name, { name: ENV_SET.name, label: 'X' }, 409, 'RESOURCE_CONFLICT');
        await refusal({}, PACKAGED.name, { name: PACKAGED.name, label: 'X' }, 409, 'RESOURCE_CONFLICT');
    });

    it('a name failing the metadata name rule is 400, and the message states the rule the schema enforces', async () => {
        const res = await refusal({}, PACKAGED.name, { name: 'My Copy', label: 'X' }, 400, 'VALIDATION_FAILED');
        await refusal({}, PACKAGED.name, { name: '9copy', label: 'X' }, 400, 'VALIDATION_FAILED');
        // `SnakeCaseIdentifierSchema` is `^[a-z][a-z0-9_]*$`: a leading
        // underscore is refused, so the message must not offer one.
        await refusal({}, PACKAGED.name, { name: '_copy', label: 'X' }, 400, 'VALIDATION_FAILED');
        const message = String((res as any).response.body.error.message);
        expect(message).toContain('start with a lowercase letter');
        expect(message).not.toContain('underscore)');
        expect(message).not.toMatch(/letter or underscore/);
    });

    it('the body is closed and both keys are required — 400', async () => {
        await refusal({}, PACKAGED.name, { label: 'X' }, 400, 'VALIDATION_FAILED');
        await refusal({}, PACKAGED.name, { name: 'x_copy' }, 400, 'VALIDATION_FAILED');
        await refusal({}, PACKAGED.name, { name: 'x_copy', label: 'X', adminScope: {} }, 400, 'VALIDATION_FAILED');
        await refusal({}, PACKAGED.name, ['x_copy'], 400, 'VALIDATION_FAILED');
    });

    it('a deeper path is refused with the shape named, never passed on', async () => {
        const h = boot();
        const res = await h.dispatcher.handleSecurity(`/permission-sets/${PACKAGED.name}/clone/extra`, 'POST', { name: 'x_copy', label: 'X' }, {}, HOLDER());
        expect(statusOf(res)).toBe(400);
        expect(h.saves).toEqual([]);
    });

    it('no security catalog bound is 503, never a 404', async () => {
        await refusal({ unbound: true }, PACKAGED.name, { name: 'x_copy', label: 'X' }, 503, 'SERVICE_UNAVAILABLE');
    });

    it('a catalog read that fails is 503, never a 404', async () => {
        await refusal({ catalogError: new Error('registry down') }, PACKAGED.name, { name: 'x_copy', label: 'X' }, 503, 'SERVICE_UNAVAILABLE');
    });

    it('a save the store refuses keeps the store\'s own status and code', async () => {
        const conflict = Object.assign(new Error('a row already exists'), { status: 409, statusCode: 409, code: 'RESOURCE_CONFLICT' });
        await refusal({ saveError: conflict }, PACKAGED.name, { name: 'x_copy', label: 'X' }, 409, 'RESOURCE_CONFLICT');
    });

    it('a save that loses the race for the name is the name-taken 409, in the door\'s words — never the /meta door\'s If-Match advice', async () => {
        // [#23577] The create-only save's pin refused: a row was written under
        // the target name after the catalog read. The protocol's conflict text
        // speaks to a `/meta` caller ("Send that version as If-Match …"); this
        // door takes no version, so it answers its own name-taken refusal.
        const lostRace = Object.assign(
            new Error(
                'permission/x_copy: this save asserted that no active row exists (the first-write pin, If-None-Match: * on '
                + 'the REST door), but one does (current is v1). Send that version as If-Match to save over it, or re-read '
                + 'the item to merge first.',
            ),
            { status: 409, code: 'METADATA_CONFLICT', currentVersion: 'v1' },
        );
        const h = boot({ saveError: lostRace });
        const res = await clone(h, HOLDER(), PACKAGED.name, { name: 'x_copy', label: 'X' });
        expect(statusOf(res)).toBe(409);
        expect(codeOf(res)).toBe('RESOURCE_CONFLICT');
        const message = String((res as any).response.body.error.message);
        expect(message.startsWith("Permission set 'x_copy' already exists")).toBe(true);
        expect(message).not.toContain('If-Match');
        expect(message).not.toContain('If-None-Match');
        // The same refusal a name the catalog already held reads.
        const held = await clone(boot(), HOLDER(), PACKAGED.name, { name: ENV_SET.name, label: 'X' });
        expect(message).toBe(String((held as any).response.body.error.message).replaceAll(ENV_SET.name, 'x_copy'));
    });

    it('a given target that is unknown or read-only is 422 WRITABLE_PACKAGE_REQUIRED, naming the package, with no ensure and no save', async () => {
        for (const target of ['com.acme.nowhere', 'crm', 'com.vendor.app']) {
            const res = await refusal({}, PACKAGED.name, { name: 'x_copy', label: 'X', package: target }, 422, 'WRITABLE_PACKAGE_REQUIRED');
            expect((res as any).response.body.error.details?.packageId ?? (res as any).response.body.error.packageId, target).toBe(target);
        }
    });

    it('a given writable target that cannot reach the source\'s package is 409, with no save', async () => {
        const res = await refusal({}, PACKAGED.name, { name: 'x_copy', label: 'X', package: 'com.acme.island' }, 409, 'RESOURCE_CONFLICT');
        expect(String((res as any).response.body.error.message)).toContain("'crm'");
        // The source-package limb alone: every object this set grants on is a
        // platform object, so only its package is out of the island's reach.
        await refusal({}, CRM_SYS_SET.name, { name: 'y_copy', label: 'Y', package: 'com.acme.island' }, 409, 'RESOURCE_CONFLICT');
    });

    it('a given target that cannot reach an object the set grants on is 409, even for an environment-authored source', async () => {
        // ENV_SET has no package — so no source-package question — but grants on
        // `account`, which `crm` owns and `com.acme.island` does not declare.
        const res = await refusal({}, ENV_SET.name, { name: 'x_copy', label: 'X', package: 'com.acme.island' }, 409, 'RESOURCE_CONFLICT');
        expect(String((res as any).response.body.error.message)).toContain("'account' (package 'crm')");
    });

    it('[#38174] a kernel source lands in a named writable package that declares no dependency on the kernel', async () => {
        // `com.acme.ext` declares `crm` (which owns `account`, the one object
        // the set grants on) and nothing on the kernel package: a kernel
        // package is in every resolution closure (ADR-0150 D3), so the door
        // asks no source-package question of it.
        const h = boot();
        const res = await clone(h, HOLDER(), KERNEL_SET.name, { name: 'my_member', label: 'My Member', package: 'com.acme.ext' });
        expect(statusOf(res), JSON.stringify((res as any)?.response?.body)).toBe(200);
        expect(h.saves[0].packageId).toBe('com.acme.ext');
        expect(h.ensures).toEqual([]);
        expect((res as any).response.body.data.package).toBe('com.acme.ext');
    });

    it('[#38174] CONTROL — a kernel source still answers the objects question: a target that cannot reach `account` is 409', async () => {
        const res = await refusal({}, KERNEL_SET.name, { name: 'my_member', label: 'My Member', package: 'com.acme.island' }, 409, 'RESOURCE_CONFLICT');
        const message = String((res as any).response.body.error.message);
        expect(message).toContain("'account' (package 'crm')");
        expect(message).not.toContain(`declares no dependency on '${KERNEL}'`);
    });

    it('CONTROL — a platform object is reachable from any target, as at the save gate', async () => {
        const h = boot();
        const res = await clone(h, HOLDER(), SYS_ONLY_SET.name, { name: 'sys_only_copy', label: 'X', package: 'com.acme.island' });
        expect(statusOf(res), JSON.stringify((res as any)?.response?.body)).toBe(200);
        expect(h.saves[0].packageId).toBe('com.acme.island');
    });

    it('an empty or non-string `package` is 400, never read as omitted', async () => {
        await refusal({}, PACKAGED.name, { name: 'x_copy', label: 'X', package: '' }, 400, 'VALIDATION_FAILED');
        await refusal({}, PACKAGED.name, { name: 'x_copy', label: 'X', package: 7 }, 400, 'VALIDATION_FAILED');
    });

    it('a pair the ensure door refuses keeps the ensure door\'s status and code, and nothing is saved', async () => {
        const refused = Object.assign(new Error("Package 'crm' declares no namespace"), { statusCode: 409, code: 'RESOURCE_CONFLICT' });
        await refusal({ ensureError: refused }, PACKAGED.name, { name: 'x_copy', label: 'X' }, 409, 'RESOURCE_CONFLICT');
    });

    it('a packaged source with no ensure door to call is 501 — never a package-less save', async () => {
        const h = boot({ noEnsure: true });
        const res = await clone(h, HOLDER(), PACKAGED.name, { name: 'x_copy', label: 'X' });
        expect(statusOf(res)).toBe(501);
        expect(h.saves).toEqual([]);
    });

    it('no metadata protocol to save through is 501', async () => {
        const h = boot({ noProtocol: true });
        const res = await clone(h, HOLDER(), PACKAGED.name, { name: 'x_copy', label: 'X' });
        expect(statusOf(res)).toBe(501);
    });
});

// [ADR-0131 D3] The walled catalog refusal: a clone creates an environment
// permission set, so under a wall it is the platform operator's. Same predicate
// and envelope as the dispatcher's `PUT /meta` (`meta-walled-catalog-refusal.test.ts`).
describe('the permission-set clone door — the walled catalog refusal (ADR-0131 D3)', () => {
    const TENANT_HOLDER = () => ctx({ userId: 'u_tenant', tenantId: 'org_a', positions: [], systemPermissions: ['manage_metadata'], posture: 'TENANT_ADMIN' });
    const OPERATOR = () => ctx({ userId: 'u_operator', positions: [], systemPermissions: ['manage_metadata'], posture: 'PLATFORM_ADMIN' });

    for (const posture of ['isolated', 'group'] as const) {
        it(`${posture}: a tenant manage_metadata holder is refused 403 PERMISSION_DENIED, and nothing is saved`, async () => {
            const h = boot({ posture });
            const res = await clone(h, TENANT_HOLDER(), PACKAGED.name, { name: 'my_sales_rep', label: 'My Sales Rep' });
            expect(statusOf(res)).toBe(403);
            expect(codeOf(res)).toBe('PERMISSION_DENIED');
            expect(String((res as any)?.response?.body?.error?.message)).toContain(`'${posture}' tenancy posture`);
            expect(h.saves).toHaveLength(0);
            // The walled refusal answers before the pair is ensured.
            expect(h.ensures).toEqual([]);
        });

        it(`${posture}: CONTROL — the platform operator rung clones`, async () => {
            const h = boot({ posture });
            const res = await clone(h, OPERATOR(), PACKAGED.name, { name: 'my_sales_rep', label: 'My Sales Rep' });
            expect(statusOf(res)).toBe(200);
            expect(h.saves).toHaveLength(1);
        });
    }

    it('single: CONTROL — the same tenant holder clones, unchanged', async () => {
        const h = boot({ posture: 'single' });
        const res = await clone(h, TENANT_HOLDER(), PACKAGED.name, { name: 'my_sales_rep', label: 'My Sales Rep' });
        expect(statusOf(res)).toBe(200);
        expect(h.saves).toHaveLength(1);
    });

    it('the capability gate still answers first under a wall', async () => {
        const h = boot({ posture: 'isolated' });
        const res = await clone(h, NON_HOLDER(), PACKAGED.name, { name: 'my_sales_rep', label: 'My Sales Rep' });
        expect(statusOf(res)).toBe(403);
        expect(String((res as any)?.response?.body?.error?.message)).toContain('`manage_metadata`');
        expect(h.saves).toHaveLength(0);
    });
});

describe('[cloud#3814 D1] declared replicas on the Redis driver: a copy that would create the pair is refused', () => {
    const ENV = ['OS_CLUSTER_REPLICAS', 'OS_EXPECT_MULTI_NODE'] as const;
    const prior: Partial<Record<(typeof ENV)[number], string | undefined>> = {};
    beforeEach(() => { for (const k of ENV) { prior[k] = process.env[k]; delete process.env[k]; } });
    afterEach(() => {
        for (const k of ENV) {
            if (prior[k] === undefined) delete process.env[k];
            else process.env[k] = prior[k];
        }
    });

    for (const [label, key, value] of [['OS_CLUSTER_REPLICAS=3', 'OS_CLUSTER_REPLICAS', '3'], ['OS_EXPECT_MULTI_NODE=true', 'OS_EXPECT_MULTI_NODE', 'true']] as const) {
        it(`${label}: the default landing needs 'crm.custom', which this replica lacks — 409 ${MULTI_REPLICA_PACKAGE_CHANGE_REFUSED}, no ensure, no save`, async () => {
            process.env[key] = value;
            const h = boot({ clusterDriver: 'redis' });

            const res = await clone(h, HOLDER(), PACKAGED.name, { name: 'my_sales_rep', label: 'My Sales Rep' });

            expect(statusOf(res)).toBe(409);
            expect(codeOf(res)).toBe(MULTI_REPLICA_PACKAGE_CHANGE_REFUSED);
            const message = String((res as any)?.response?.body?.error?.message);
            expect(message).toContain("'crm.custom'");
            expect(message).toContain('restart every replica');
            expect(h.ensures).toEqual([]);
            expect(h.saves).toHaveLength(0);
        });
    }

    it('a pair this replica already serves is reused: 200, saved there', async () => {
        const h = boot({ clusterDriver: 'redis' });
        expect(statusOf(await clone(h, HOLDER(), PACKAGED.name, { name: 'first_copy', label: 'First' }))).toBe(200);
        process.env.OS_CLUSTER_REPLICAS = '3';

        const second = await clone(h, HOLDER(), PACKAGED.name, { name: 'second_copy', label: 'Second' });

        expect(statusOf(second)).toBe(200);
        expect(h.saves.map((s) => s.packageId)).toEqual(['crm.custom', 'crm.custom']);
        expect((second as any).response.body.data.noticeCode).toBe('PERMISSION_SET_CLONE_IN_PACKAGE');
    });

    it('an environment-authored set and an explicit writable target create no package and are not refused', async () => {
        process.env.OS_CLUSTER_REPLICAS = '3';
        const h = boot({ clusterDriver: 'redis' });

        expect(statusOf(await clone(h, HOLDER(), ENV_SET.name, { name: 'env_reader_copy', label: 'Env Reader Copy' }))).toBe(200);
        expect(statusOf(await clone(h, HOLDER(), PACKAGED.name, { name: 'ext_copy', label: 'Ext Copy', package: 'com.acme.ext' }))).toBe(200);
        expect(h.ensures).toEqual([]);
        expect(h.saves).toHaveLength(2);
    });

    for (const [label, env, driver] of [
        ['a single node on redis', {}, 'redis'],
        ['declared replicas on the in-process driver', { OS_CLUSTER_REPLICAS: '3' }, 'memory'],
        ['declared replicas with no cluster service composed', { OS_CLUSTER_REPLICAS: '3' }, undefined],
    ] as const) {
        it(`CONTROL — ${label}: the default landing ensures the pair, as before`, async () => {
            Object.assign(process.env, env);
            const h = boot({ clusterDriver: driver });

            const res = await clone(h, HOLDER(), PACKAGED.name, { name: 'my_sales_rep', label: 'My Sales Rep' });

            expect(statusOf(res)).toBe(200);
            expect(h.ensures).toEqual(['crm']);
            expect(h.saves.map((s) => s.packageId)).toEqual(['crm.custom']);
        });
    }
});

describe('[cloud#3814 D1] declared replicas on the Redis driver: the pair probed is the App\'s pair (pairOf), as the ensure derives it', () => {
    const prior = process.env.OS_CLUSTER_REPLICAS;
    afterEach(() => {
        if (prior === undefined) delete process.env.OS_CLUSTER_REPLICAS;
        else process.env.OS_CLUSTER_REPLICAS = prior;
    });

    it('a member of an installed App whose pair is absent: 409 naming the App\'s pair, no ensure, no save', async () => {
        const h = boot({ clusterDriver: 'redis', appMember: true });
        process.env.OS_CLUSTER_REPLICAS = '3';

        const res = await clone(h, HOLDER(), SUITE_SET.name, { name: 'my_suite_reader', label: 'My Suite Reader' });

        expect(statusOf(res)).toBe(409);
        expect(codeOf(res)).toBe(MULTI_REPLICA_PACKAGE_CHANGE_REFUSED);
        expect(String((res as any)?.response?.body?.error?.message)).toContain(`'${SUITE_APP}.custom'`);
        expect(h.ensures).toEqual([]);
        expect(h.saves).toHaveLength(0);
    });

    it('…refused too while only the member\'s legacy per-package pair is installed: the ensure would still create the App\'s', async () => {
        const h = boot({ clusterDriver: 'redis', appMember: true, legacyMemberPair: true });
        process.env.OS_CLUSTER_REPLICAS = '3';

        const res = await clone(h, HOLDER(), SUITE_SET.name, { name: 'my_suite_reader', label: 'My Suite Reader' });

        expect(statusOf(res)).toBe(409);
        expect(codeOf(res)).toBe(MULTI_REPLICA_PACKAGE_CHANGE_REFUSED);
        expect(h.ensures).toEqual([]);
        expect(h.saves).toHaveLength(0);
    });

    it('a member whose App\'s pair this replica already serves: 200, saved in the App\'s pair, nothing created', async () => {
        const h = boot({ clusterDriver: 'redis', appMember: true });
        const first = await clone(h, HOLDER(), SUITE_SET.name, { name: 'first_suite_reader', label: 'First' });
        expect(statusOf(first)).toBe(200);
        expect(h.saves.map((s) => s.packageId)).toEqual([`${SUITE_APP}.custom`]);
        process.env.OS_CLUSTER_REPLICAS = '3';

        const second = await clone(h, HOLDER(), SUITE_SET.name, { name: 'second_suite_reader', label: 'Second' });

        expect(statusOf(second)).toBe(200);
        expect(h.saves.map((s) => s.packageId)).toEqual([`${SUITE_APP}.custom`, `${SUITE_APP}.custom`]);
        expect((second as any).response.body.data.noticeCode).toBe('PERMISSION_SET_CLONE_IN_PACKAGE');
    });
});

describe('an explicit `package` naming an App member\'s pair — the target rule reads the save gate\'s closure', () => {
    it('a set the member ships, granting on an object the member owns, lands in the App\'s pair when the caller names it', async () => {
        const h = boot({ appMember: true });
        // The App's pair, made the way a default landing makes it.
        const first = await clone(h, HOLDER(), SUITE_LEAD_SET.name, { name: 'first_lead_reader', label: 'First' });
        expect(statusOf(first)).toBe(200);
        expect(h.saves.map((s) => s.packageId)).toEqual([`${SUITE_APP}.custom`]);

        const res = await clone(h, HOLDER(), SUITE_LEAD_SET.name, { name: 'my_lead_reader', label: 'My Lead Reader', package: `${SUITE_APP}.custom` });

        expect(statusOf(res), JSON.stringify((res as any)?.response?.body)).toBe(200);
        expect(h.saves.map((s) => s.packageId)).toEqual([`${SUITE_APP}.custom`, `${SUITE_APP}.custom`]);
        expect(h.ensures).toEqual([SUITE_MEMBER]);
    });

    it('CONTROL — a writable package that declares the App but is not the member\'s pair stays refused 409 outside the closure: no ensure, no save', async () => {
        const h = boot({ appMember: true });

        const res = await clone(h, HOLDER(), SUITE_LEAD_SET.name, { name: 'ext_lead_reader', label: 'Ext Lead Reader', package: SUITE_EXT });

        expect(statusOf(res)).toBe(409);
        expect(codeOf(res)).toBe('RESOURCE_CONFLICT');
        expect(String((res as any)?.response?.body?.error?.message)).toContain('[new_similar_target_outside_closure]');
        expect(h.ensures).toEqual([]);
        expect(h.saves).toHaveLength(0);
    });
});

// [#40333, ADR-0146 D3, ruling record 7882924148] Every Setup copy names the
// organization customization package, and that package's save admits a set
// granting on any installed app's objects. So a target that IS that package
// (its id AND its namespace) asks neither closure question; only the
// installed and writable questions remain. A package that only shares the id
// is an author's, and keeps both questions.
describe('[#40333] an explicit `package` naming the organization customization package asks no closure question', () => {
    const ORG = ORGANIZATION_CUSTOMIZATION_PACKAGE_ID;

    it('a copy of an app-shipped set lands there: 200, saved into the package, no ensure', async () => {
        // PACKAGED is `crm`'s and grants on `account`, which `crm` owns; the
        // package declares no dependency on `crm`.
        const h = boot({ organizationCustomization: 'installed' });

        const res = await clone(h, HOLDER(), PACKAGED.name, { name: 'senior_sales_rep', label: 'Senior Sales Rep', package: ORG });

        expect(statusOf(res), JSON.stringify((res as any)?.response?.body)).toBe(200);
        expect(h.saves).toHaveLength(1);
        expect(h.saves[0].packageId).toBe(ORG);
        expect(h.saves[0].createOnly).toBe(true);
        expect(h.saves[0].item.objects).toEqual(PACKAGED.objects);
        expect(h.saves[0].item).not.toHaveProperty('_packageId');
        expect(h.ensures).toEqual([]);
        expect((res as any).response.body.data.package).toBe(ORG);
    });

    it('a copy of a set already in the package that grants on an app object lands there: 200', async () => {
        const h = boot({ organizationCustomization: 'installed' });

        const res = await clone(h, HOLDER(), ORG_SET.name, { name: 'org_sales_reader_copy', label: 'Org Sales Reader Copy', package: ORG });

        expect(statusOf(res), JSON.stringify((res as any)?.response?.body)).toBe(200);
        expect(h.saves.map((s) => s.packageId)).toEqual([ORG]);
        expect(h.saves[0].item.objects).toEqual(ORG_SET.objects);
        expect(h.ensures).toEqual([]);
    });

    it('a kernel-shipped or environment-authored set granting on an app object lands there too: the objects question is not asked', async () => {
        for (const source of [KERNEL_SET.name, ENV_SET.name]) {
            const h = boot({ organizationCustomization: 'installed' });

            const res = await clone(h, HOLDER(), source, { name: 'org_copy', label: 'Org Copy', package: ORG });

            expect(statusOf(res), JSON.stringify((res as any)?.response?.body)).toBe(200);
            expect(h.saves.map((s) => s.packageId), source).toEqual([ORG]);
        }
    });

    it('CONTROL — a package under the same id with another namespace is an author\'s: still 409 outside the closure, no save', async () => {
        for (const source of [PACKAGED.name, ENV_SET.name]) {
            const h = boot({ organizationCustomization: 'impostor' });

            const res = await clone(h, HOLDER(), source, { name: 'x_copy', label: 'X', package: ORG });

            expect(statusOf(res), source).toBe(409);
            expect(codeOf(res), source).toBe('RESOURCE_CONFLICT');
            expect(String((res as any)?.response?.body?.error?.message), source).toContain('[new_similar_target_outside_closure]');
            expect(h.saves, source).toEqual([]);
        }
    });

    it('CONTROL — the installed question still stands: absent, the package is 422 WRITABLE_PACKAGE_REQUIRED, no save', async () => {
        const h = boot();

        const res = await clone(h, HOLDER(), PACKAGED.name, { name: 'x_copy', label: 'X', package: ORG });

        expect(statusOf(res)).toBe(422);
        expect(codeOf(res)).toBe('WRITABLE_PACKAGE_REQUIRED');
        expect(h.saves).toEqual([]);
    });
});

// [#37811] This door's 501 sentence is the operation-message catalog's, in the
// request's top `Accept-Language` tag: byte-identical English with no header,
// the catalog's Japanese under `ja-JP`, and `Vary: Accept-Language` either way.
const JA_37811 = { request: { headers: { 'accept-language': 'ja-JP,ja;q=0.9' } } };
const LANGS_37811 = [['en', {}], ['ja-JP', JA_37811]] as const;
const sentence37811 = (locale: 'en' | 'ja-JP', key: string, params: Record<string, string> = {}): string =>
    BUILTIN_OPERATION_MESSAGES[locale][key].replace(/\{\{(\w+)\}\}/g, (_m, name: string) => params[name] ?? '');
const vary37811 = (response: unknown): unknown => (response as any)?.headers?.Vary;

describe('[#37811] the clone door\'s 501s follow the request\'s language', () => {
    it('permission_set_clone_pair_unsupported names the set and its read-only package', async () => {
        for (const [locale, extra] of LANGS_37811) {
            const h = boot({ noEnsure: true });
            const res = await clone(h, { ...HOLDER(), ...extra } as HttpProtocolContext, PACKAGED.name, { name: 'x_copy', label: 'X' });
            expect(statusOf(res)).toBe(501);
            expect(res.response?.body?.error?.code).toBe('NOT_IMPLEMENTED');
            expect(res.response?.body?.error?.message).toBe(sentence37811(locale, 'permission_set_clone_pair_unsupported', {
                name: PACKAGED.name,
                packageId: PACKAGED.packageId,
            }));
            expect(vary37811(res.response)).toBe('Accept-Language');
            expect(h.saves).toEqual([]);
        }
    });

    it('permission_set_clone_no_protocol', async () => {
        for (const [locale, extra] of LANGS_37811) {
            const h = boot({ noProtocol: true });
            const res = await clone(h, { ...HOLDER(), ...extra } as HttpProtocolContext, PACKAGED.name, { name: 'x_copy', label: 'X' });
            expect(statusOf(res)).toBe(501);
            expect(res.response?.body?.error?.message).toBe(sentence37811(locale, 'permission_set_clone_no_protocol'));
            expect(vary37811(res.response)).toBe('Accept-Language');
        }
    });
});

describe('[#38174] a copy with no package to land in is refused by the kernel, in this door\'s words', () => {
    // The kernel's package-less create refusal (ADR-0070 D1), as
    // `packagelessCreateError` in `@objectstack/metadata-protocol` throws it:
    // its sentence prescribes the metadata door's `?package=`, which this door
    // does not read.
    const kernelRefusal = (writablePackages?: string[]) => Object.assign(
        new Error('Cannot create permission/env_reader_copy with no package: … (on the REST door add ?package=PKG …)'),
        { code: 'WRITABLE_PACKAGE_REQUIRED', status: 422, docs: 'docs/adr/0070-package-first-authoring.md', ...(writablePackages ? { writablePackages } : {}) },
    );

    it('a loose source with no target: 422 WRITABLE_PACKAGE_REQUIRED naming the body\'s `package` and the writable packages', async () => {
        const h = boot({ saveError: kernelRefusal(['crm.custom', 'sales']) });
        const res = await clone(h, HOLDER(), ENV_SET.name, { name: 'env_reader_copy', label: 'Env Reader Copy' });
        expect(statusOf(res)).toBe(422);
        expect(codeOf(res)).toBe('WRITABLE_PACKAGE_REQUIRED');
        const message = String((res as any).response.body.error.message);
        expect(message).toContain(`Cannot clone permission set '${ENV_SET.name}' as 'env_reader_copy' with no package`);
        expect(message).toContain('Name one with `package` in the request body');
        expect(message).toContain('Writable packages here: crm.custom, sales.');
        expect(message).not.toContain('?package=');
    });

    it('a kernel source with no pair answers the same', async () => {
        const h = boot({ saveError: kernelRefusal([]) });
        const res = await clone(h, HOLDER(), KERNEL_SET.name, { name: 'my_member', label: 'My Member' });
        expect(statusOf(res)).toBe(422);
        expect(codeOf(res)).toBe('WRITABLE_PACKAGE_REQUIRED');
        expect(String((res as any).response.body.error.message)).toContain('No package in this environment is writable');
    });

    it('CONTROL — a D1 read-only-base refusal (it names a package) keeps the kernel\'s own sentence', async () => {
        const named = Object.assign(new Error('Cannot save permission into read-only package \'crm\'.'), {
            code: 'WRITABLE_PACKAGE_REQUIRED', status: 422, packageId: 'crm',
        });
        const h = boot({ saveError: named });
        const res = await clone(h, HOLDER(), ENV_SET.name, { name: 'env_reader_copy', label: 'Env Reader Copy' });
        expect(statusOf(res)).toBe(422);
        expect(String((res as any).response.body.error.message)).toContain('read-only package');
    });
});

describe('[objectstack#41215] the copy carries the description the administrator wrote', () => {
    it('a given description replaces the source\'s; an empty one leaves none; none given keeps the source\'s', async () => {
        const described = boot();
        await clone(described, HOLDER(), PACKAGED.name, { name: 'my_copy', label: '我的销售', description: '华南销售用' });
        expect(described.saves[0].item.description).toBe('华南销售用');

        const emptied = boot();
        await clone(emptied, HOLDER(), PACKAGED.name, { name: 'my_copy', label: 'X', description: '' });
        expect(emptied.saves[0].item).not.toHaveProperty('description');

        // CONTROL — the key left out keeps the source's, as before.
        const kept = boot();
        await clone(kept, HOLDER(), PACKAGED.name, { name: 'my_copy', label: 'X' });
        expect(kept.saves[0].item.description).toBe(PACKAGED.description);
    });

    it('a description that is not a string is 400, and nothing is saved', async () => {
        const h = boot();
        const res = await clone(h, HOLDER(), PACKAGED.name, { name: 'my_copy', label: 'X', description: 42 });
        expect(statusOf(res)).toBe(400);
        expect(codeOf(res)).toBe('VALIDATION_FAILED');
        expect(h.saves).toEqual([]);
    });
});
