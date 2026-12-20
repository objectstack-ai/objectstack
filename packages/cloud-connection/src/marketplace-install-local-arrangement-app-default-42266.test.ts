// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42266] The install-local default-visibility refusal names the app's
 * declared default, read the way the Setup door reads `appDefault`, never
 * "no value" (the protocol doors' sentence is pinned beside its judge).
 */

import { describe, expect, it } from 'vitest';
import { installArrangementRefusals, type ArrangementInstallRegistry } from './marketplace-install-local-arrangement.js';

const BASE = 'com.acme.crm';
const PAIR = 'com.acme.crm.custom';
const MANIFESTS: Record<string, Record<string, unknown>> = {
    [BASE]: { id: BASE, type: 'app', namespace: 'crm' },
};

function registryOf(declared: Record<string, unknown> | undefined, stored: Record<string, unknown> | undefined): ArrangementInstallRegistry {
    return {
        getPackage: (id) => (MANIFESTS[id] ? { manifest: MANIFESTS[id] } : undefined),
        getObjectOwner: (name) => (name === 'crm_account' ? { packageId: BASE, definition: declared } : undefined),
        getObjectContributors: (name) => (name === 'crm_account' && stored
            ? [{ packageId: PAIR, ownership: 'extend', definition: { extend: 'crm_account', ...stored } }]
            : []),
    };
}

const pair = (...objectExtensions: Array<Record<string, unknown>>) => {
    const declared = { id: PAIR, version: '1.0.0', namespace: 'crm_custom', dependencies: { [BASE]: '*' } };
    return [{ id: PAIR, declared, body: { ...declared, objectExtensions } }];
};

describe('[#42266] install-local names the app\'s default as the Setup door reads it', () => {
    it('a pair that sets a value over none names the app\'s declared default, never "no value"', () => {
        const refusals = installArrangementRefusals(
            pair({ extend: 'crm_account', sharingModel: 'public_read' }),
            registryOf({ name: 'crm_account', sharingModel: 'public_read_write' }, {}),
        );
        expect(refusals.map((r) => [r.object, r.key])).toEqual([['crm_account', 'sharingModel']]);
        expect(refusals[0].message).toContain("from the app's default ('public_read_write') to 'public_read'");
        expect(refusals[0].message).not.toContain('no value');
    });

    it('a pair that drops its value names the app\'s default it returns to: an unset declaration is private', () => {
        const refusals = installArrangementRefusals(
            pair({ extend: 'crm_account' }),
            registryOf({ name: 'crm_account' }, { sharingModel: 'public_read' }),
        );
        expect(refusals[0].message).toContain("from 'public_read' to the app's default ('private')");
    });

    it('a change between two values names no default', () => {
        const refusals = installArrangementRefusals(
            pair({ extend: 'crm_account', sharingModel: 'public_read' }),
            registryOf({ name: 'crm_account', sharingModel: 'public_read_write' }, { sharingModel: 'private' }),
        );
        expect(refusals[0].message).toContain("from 'private' to 'public_read'");
        expect(refusals[0].message).not.toContain("the app's default");
    });
});
