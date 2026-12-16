// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40333] The organization customization package as the doors meet it: the id
 * AND the namespace, and one sentence per refused act (ADR-0146 D3 merge
 * question 21).
 */

import { describe, it, expect } from 'vitest';
import {
    isInstalledOrganizationCustomizationPackage,
    isOrganizationCustomizationManifest,
    isOrganizationCustomizationRefusalError,
    organizationCustomizationManifestRefusal,
    organizationCustomizationRefusalError,
    organizationCustomizationRefusalMessage,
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
