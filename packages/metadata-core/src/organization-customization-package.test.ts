// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40333] The organization customization package as the doors meet it: the id
 * AND the namespace, and one sentence per refused act (ADR-0146 D3 merge
 * question 21).
 */

import { describe, it, expect } from 'vitest';
import { PackageExportManifestSchema } from '@objectstack/spec/api';
import {
    isInstalledOrganizationCustomizationPackage,
    isOrganizationCustomizationManifest,
    isOrganizationCustomizationRefusalError,
    organizationCustomizationManifestRefusal,
    organizationCustomizationRefusalError,
    organizationCustomizationRefusalMessage,
    organizationCustomizationTypeRefusalMessage,
    ORGANIZATION_CUSTOMIZATION_ENSURED_VERSION,
    type OrganizationCustomizationRefusedAct,
} from './organization-customization-package.js';

const ID = 'com.objectstack.organization-customization';
const NS = 'org_customization';

describe('isOrganizationCustomizationManifest: the id AND the namespace', () => {
    it('the manifest its ensure door writes is the package', () => {
        expect(isOrganizationCustomizationManifest({ id: ID, namespace: NS, name: 'Organization customization' })).toBe(true);
    });

    it('the id with another namespace, or none, is not', () => {
        for (const namespace of ['orgcust', 'organization_customization', '', undefined]) {
            expect(isOrganizationCustomizationManifest({ id: ID, namespace }), String(namespace)).toBe(false);
        }
    });

    it('the namespace under another id is not', () => {
        expect(isOrganizationCustomizationManifest({ id: 'com.acme.org', namespace: NS })).toBe(false);
    });

    it('a non-object is not', () => {
        for (const value of [undefined, null, ID, 7]) expect(isOrganizationCustomizationManifest(value)).toBe(false);
    });
});

describe('isInstalledOrganizationCustomizationPackage: read off the registry row', () => {
    const lookup = (rows: Record<string, unknown>) => (id: string) => rows[id];

    it('the installed package is held', () => {
        expect(isInstalledOrganizationCustomizationPackage(ID, lookup({ [ID]: { manifest: { id: ID, namespace: NS } } }))).toBe(true);
    });

    it('a row under the id with another namespace is not; nor an absent row, another id, or no lookup', () => {
        expect(isInstalledOrganizationCustomizationPackage(ID, lookup({ [ID]: { manifest: { id: ID, namespace: 'x' } } }))).toBe(false);
        expect(isInstalledOrganizationCustomizationPackage(ID, lookup({}))).toBe(false);
        expect(isInstalledOrganizationCustomizationPackage('com.acme.x', lookup({ 'com.acme.x': { manifest: { id: ID, namespace: NS } } }))).toBe(false);
        expect(isInstalledOrganizationCustomizationPackage(ID, undefined)).toBe(false);
    });
});

describe('the five refused acts: one sentence each, thrown 409 RESOURCE_CONFLICT below HTTP', () => {
    const ACTS: Record<OrganizationCustomizationRefusedAct, string> = {
        'disable': 'never disabled',
        'uninstall': 'never uninstalled',
        'duplicate': 'never the source of a duplicate',
        'edit-manifest': 'manifest is fixed',
        'install-disabled': 'never installed disabled',
    };

    for (const [act, phrase] of Object.entries(ACTS) as [OrganizationCustomizationRefusedAct, string][]) {
        it(`${act}: names the package, the act and that nothing changed`, () => {
            const message = organizationCustomizationRefusalMessage(act);
            expect(message).toContain(`Package '${ID}' is the deployment's organization customization package`);
            expect(message).toContain(phrase);
            expect(message).toContain('Nothing was changed.');
            const err = organizationCustomizationRefusalError(act);
            expect(err).toMatchObject({ statusCode: 409, code: 'RESOURCE_CONFLICT', act, message });
            expect(isOrganizationCustomizationRefusalError(err)).toBe(true);
        });
    }

    it('another error is not the carrier', () => {
        expect(isOrganizationCustomizationRefusalError(new Error('x'))).toBe(false);
        expect(isOrganizationCustomizationRefusalError(Object.assign(new Error('x'), { statusCode: 409 }))).toBe(false);
    });
});

describe('organizationCustomizationManifestRefusal: only the manifest its ensure door writes installs', () => {
    const ENSURED = { id: ID, name: 'Organization customization', version: '0.1.0', type: 'module', scope: 'project', namespace: NS };

    it('the ensured manifest, with or without scope, is admitted', () => {
        expect(organizationCustomizationManifestRefusal(ENSURED)).toBeUndefined();
        const { scope: _scope, ...noScope } = ENSURED;
        expect(organizationCustomizationManifestRefusal(noScope)).toBeUndefined();
    });

    it('any other name, version, type, scope, dependency or key is refused, naming it', () => {
        const cases: Array<[Record<string, unknown>, string]> = [
            [{ ...ENSURED, name: 'X' }, '`name`'],
            [{ ...ENSURED, version: '1.0.0' }, '`version`'],
            [{ ...ENSURED, type: 'app' }, '`type`'],
            [{ ...ENSURED, scope: 'cloud' }, '`scope`'],
            [{ ...ENSURED, dependencies: {} }, '`dependencies`'],
        ];
        for (const [manifest, named] of cases) {
            const refusal = organizationCustomizationManifestRefusal(manifest);
            expect(refusal, named).toContain(named);
            expect(refusal).toContain('Nothing was installed.');
        }
    });

    it('is silent for any manifest that is not the package', () => {
        expect(organizationCustomizationManifestRefusal({ ...ENSURED, namespace: 'x', name: 'Y' })).toBeUndefined();
    });
});

describe('organizationCustomizationManifestRefusal, export shape: a real export of the package installs (L2 N4)', () => {
    const EXPORTED = PackageExportManifestSchema.parse({
        id: ID,
        name: 'Organization customization',
        version: ORGANIZATION_CUSTOMIZATION_ENSURED_VERSION,
        namespace: NS,
        positions: [{ name: 'sales_rep', label: 'Sales rep' }],
        permissions: [{ name: 'sales_read', label: 'Sales read' }],
    });

    it('an export as GET /packages/:id/export writes it (no `type`, no `scope`, items beside) is accepted', () => {
        expect(organizationCustomizationManifestRefusal(EXPORTED, { shape: 'export' })).toBeUndefined();
    });

    it('the same body is refused by the install shape, which takes only the ensured keys', () => {
        expect(organizationCustomizationManifestRefusal(EXPORTED)).toMatch(/`positions`/);
    });

    it('`type: module`, `scope: project` and empty dependencies are accepted', () => {
        expect(organizationCustomizationManifestRefusal(
            { ...EXPORTED, type: 'module', scope: 'project', dependencies: {} }, { shape: 'export' },
        )).toBeUndefined();
    });

    it('an export whose describing keys differ is refused, each one named', () => {
        const message = organizationCustomizationManifestRefusal({
            ...EXPORTED,
            name: 'Renamed',
            version: '2.0.0',
            type: 'app',
            scope: 'system',
            dependencies: { 'com.acme.crm': '^1.0.0' },
            description: 'mine',
            engines: { objectstack: '>=1' },
        }, { shape: 'export' });
        for (const key of ['name', 'version', 'type', 'scope', 'dependencies', 'description', 'engines']) {
            expect(message, key).toContain(`\`${key}\``);
        }
        expect(message).toMatch(/Nothing was installed\.$/);
    });
});

describe('organizationCustomizationTypeRefusalMessage: the type gate (merge question 18)', () => {
    it('positions, permission sets, views, object extensions and translations are admitted', () => {
        for (const type of ['position', 'permission', 'view', 'object_extension', 'translation']) {
            for (const verb of ['save', 'publish', 'install', 'rollback'] as const) {
                expect(organizationCustomizationTypeRefusalMessage(type, 'x', verb), `${type} ${verb}`).toBeUndefined();
            }
        }
    });

    it('any other type is refused with the type, the name, the package and the admitted types', () => {
        const message = organizationCustomizationTypeRefusalMessage('dashboard', 'all_accounts', 'save');
        expect(message).toContain("Cannot save dashboard 'all_accounts' into package 'com.objectstack.organization-customization'");
        expect(message).toContain('takes positions, permission sets, views, object extensions and translations of Users and Organizations only (types `position`, `permission`, `view`, `object_extension`, `translation`)');
        expect(message).toMatch(/Nothing was written\.$/);
    });

    it('[ADR-0146 D3, 2026-12-29] a translation is admitted by its keys: Users and Organizations alone', () => {
        const users = { name: 'sys_user_fields_zh_cn', locale: 'zh-CN', objects: { sys_user: { fields: { name: { label: '姓名' } } } } };
        for (const verb of ['save', 'publish', 'install', 'rollback'] as const) {
            expect(organizationCustomizationTypeRefusalMessage('translation', 'x', verb, users), verb).toBeUndefined();
        }
        const mixed = { ...users, objects: { ...users.objects, crm_lead: {} }, apps: { crm: {} } };
        expect(organizationCustomizationTypeRefusalMessage('translation', 'zh_cn', 'save', mixed)).toBe(
            "Cannot save translation 'zh_cn' into package 'com.objectstack.organization-customization': it is the deployment's "
            + 'organization customization package (ADR-0146 D3), which takes a translation of Users and Organizations only '
            + '(`objects.sys_user` and `objects.sys_organization`). This one also carries `objects.crm_lead`, `apps`. Keep only '
            + 'those two here, and save the rest into another writable package. Nothing was written.',
        );
        expect(organizationCustomizationTypeRefusalMessage('translation', 'zh_cn', 'publish', mixed)).toMatch(/Keep only those two here\. Nothing was published\.$/);
        expect(organizationCustomizationTypeRefusalMessage('translation', 'zh_cn', 'install', mixed)).toMatch(/Remove them from the body.*Nothing was installed\.$/);
        expect(organizationCustomizationTypeRefusalMessage('translation', 'zh_cn', 'rollback', mixed)).toMatch(/^Cannot roll back translation.*Nothing was restored\.$/);
        const many = { objects: Object.fromEntries('abcdefg'.split('').map((key) => [key, {}])) };
        expect(organizationCustomizationTypeRefusalMessage('translation', 'zh_cn', 'save', many)).toContain('`objects.e` (+2 more).');
    });

    it('another type is judged by its type alone, whatever its body', () => {
        expect(organizationCustomizationTypeRefusalMessage('view', 'v', 'save', { apps: {} })).toBeUndefined();
    });

    it('each verb says what was not done', () => {
        expect(organizationCustomizationTypeRefusalMessage('flow', 'f', 'publish')).toMatch(/Discard the draft.*Nothing was published\.$/);
        expect(organizationCustomizationTypeRefusalMessage('object', 'o', 'install')).toMatch(/Remove it from the body.*Nothing was installed\.$/);
        expect(organizationCustomizationTypeRefusalMessage('dashboard', 'v', 'rollback')).toMatch(/^Cannot roll back dashboard 'v'.*Delete it, or save its body.*Nothing was restored\.$/);
    });
});
