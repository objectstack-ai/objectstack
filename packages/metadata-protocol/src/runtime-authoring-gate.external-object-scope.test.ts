// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0015 §10] The gate-local `external-object-organization-scope-undeclared`
 * rule, on the pure gate: under a walled posture, an external object
 * that states no organization scope is refused at the publish, and each
 * negation of that sentence is a legitimate write. The doors themselves (save,
 * publish, restore, import, and the restart after them) are pinned on a booted
 * stack in `packages/qa/dogfood/test/external-object-scope-isolated-44402.dogfood.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { externalOrganizationScopeIsUndeclared } from '@objectstack/core';
import type { TenancyPosture } from '@objectstack/spec/security';
import { evaluateRuntimeAuthoringGate } from './runtime-authoring-gate.js';
import { bootTenancyPostureOf, EXTERNAL_OBJECT_ORGANIZATION_SCOPE_UNDECLARED as RULE } from './external-object-scope-gaps.js';

const external = (extra: Record<string, unknown> = {}) => ({
    name: 'erp_customer',
    label: 'Customer',
    datasource: 'erp',
    external: { remoteName: 'customers' },
    sharingModel: 'public_read',
    fields: { name: { type: 'text', label: 'Name' } },
    ...extra,
});

const judge = (body: unknown, extra: Partial<Parameters<typeof evaluateRuntimeAuthoringGate>[0]> = {}) =>
    evaluateRuntimeAuthoringGate({
        type: 'object', name: 'erp_customer', state: 'active', body, bootTenancyPosture: 'isolated', ...extra,
    });

type Refusal = Error & { code: string; status: number; issues: Array<Record<string, unknown>>; rulesRun: string[] };

describe('an external object that states no organization scope, under a walled posture', () => {
    it.each<TenancyPosture>(['isolated', 'group'])('is refused under %s, located, with the three declarations', (posture) => {
        const error = judge(external(), { bootTenancyPosture: posture }).error as Refusal;
        expect(error).toMatchObject({ code: 'INVALID_METADATA', status: 422 });
        expect(error.issues).toHaveLength(1);
        expect(error.issues[0]).toMatchObject({ severity: 'error', rule: RULE, where: 'object "erp_customer"', path: 'tenancy' });
        expect(error.issues[0].message).toContain(`'${posture}'`);
        for (const declaration of ['`organization_id`', '`tenancy: { enabled: false }`', '`systemFields: { tenant: false }`']) {
            expect(error.issues[0].hint).toContain(declaration);
        }
        expect(error.rulesRun).toContain(RULE);
    });

    it('is refused on a `tenancy.tenantField` the wall does not read, located there and naming the column', () => {
        const error = judge(external({ tenancy: { enabled: true, tenantField: 'org_ref' } })).error as Refusal;
        expect(error).toMatchObject({ code: 'INVALID_METADATA', status: 422 });
        expect(error.issues).toHaveLength(1);
        expect(error.issues[0]).toMatchObject({ rule: RULE, path: 'tenancy.tenantField' });
        expect(error.issues[0].hint).toContain("external.columnMap: { org_ref: 'organization_id' }");
    });

    it('is refused when it opts out of every system field at once, which states nothing about the tenant', () => {
        expect((judge(external({ systemFields: false })).error as Refusal).issues.map((i) => i.rule)).toEqual([RULE]);
    });
});

describe('every other write is judged as before', () => {
    const organizationId = { organization_id: { type: 'text', label: 'Organization' } };

    it.each<[string, Record<string, unknown>]>([
        ['shared, on `tenancy`', external({ tenancy: { enabled: false } })],
        ['shared, on `systemFields`', external({ systemFields: { tenant: false } })],
        ['walled by its own `organization_id`', external({ fields: { name: { type: 'text', label: 'Name' }, ...organizationId } })],
        ['not external', { ...external(), datasource: undefined, external: undefined }],
    ])('%s is accepted', (_label, body) => {
        expect(externalOrganizationScopeIsUndeclared(body), 'the boot would accept it too').toBe(false);
        expect(judge(body).error).toBeNull();
    });

    it.each<[string, TenancyPosture | undefined]>([
        ['the `single` posture', 'single'],
        ['a host with no service registry', undefined],
    ])('%s owes no declaration, whatever the other posture inputs say', (_label, posture) => {
        expect(judge(external(), {
            bootTenancyPosture: posture, orgWallEnforced: true, tenancyPostureInForce: 'isolated',
        }).error).toBeNull();
    });

    it('a draft is let through: publishing it is what is refused', () => {
        expect(judge(external(), { state: 'draft' }).error).toBeNull();
    });

    it('a scope the same package\'s extension states counts, as it does on the registered object', () => {
        expect(judge(external(), { ownObjectExtensionFields: organizationId }).error).toBeNull();
        expect(judge(external(), {
            pending: { objectExtensions: [{ extend: 'erp_customer', fields: organizationId }] },
        }).error).toBeNull();
    });
});

describe('the posture is read off the services as the boot reads it', () => {
    const services = (entries: Record<string, unknown>) => new Map(Object.entries(entries));

    it.each<[string, Record<string, unknown>, TenancyPosture]>([
        ['the posture the `tenancy` service names', { tenancy: { posture: 'group' } }, 'group'],
        ['a named posture over `isolationActive`', { tenancy: { posture: 'single', isolationActive: true } }, 'single'],
        ['a `tenancy` service that names none, isolation active', { tenancy: { isolationActive: true } }, 'isolated'],
        ['a `tenancy` service that names none, isolation not active', { tenancy: {}, 'org-scoping': {} }, 'single'],
        ['no `tenancy` service, `org-scoping` registered', { 'org-scoping': {} }, 'isolated'],
        ['neither service', {}, 'single'],
    ])('%s', (_label, entries, posture) => {
        expect(bootTenancyPostureOf(services(entries))).toBe(posture);
    });

    it('a `tenancy` service that cannot be read counts as absent, as at the boot', () => {
        const unreadable = {
            get: (name: string) => {
                if (name === 'tenancy') throw new Error('not ready');
                return {};
            },
        };
        expect(bootTenancyPostureOf(unreadable)).toBe('isolated');
    });

    it('no service registry answers nothing', () => {
        expect(bootTenancyPostureOf(undefined)).toBeUndefined();
    });
});
