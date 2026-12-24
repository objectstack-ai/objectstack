// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D3 · ADR-0090 Addendum] The two flow doors forward the caller's
 * permission-set addresses whole: which package's set each name is, and the
 * posts it is held through. A run that carries the caller's grants is not
 * re-resolved, so what the door drops the run does not have.
 *
 * The producer half. The run reads them as
 * `SeededRunContext.permissionSetAddresses` (`@objectstack/service-automation`).
 */

import { describe, it, expect, vi } from 'vitest';

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';
import { dispatchFlowAction, loadActionSubjectRecord } from './action-execution.js';
import { buildAutomationContext } from './domains/automation.js';

const FLOW_NAME = 'quote_generation';
const QUOTE = { name: 'generate_quote', label: 'Generate quote', objectName: 'crm_opportunity', type: 'flow', target: FLOW_NAME };
const ADDRESSES = [{ packageId: 'com.acme.crm', name: 'sales_lead', posts: [{ position: 'sales_lead', unit: 'bu_east' }, { position: null, unit: null }] }];

const ec = (more: Record<string, unknown> = {}) => ({
    userId: 'usr_1', tenantId: 'org_1', positions: ['sales_lead'], permissions: ['sales_lead'], systemPermissions: [],
    permissionSetAddresses: ADDRESSES, ...more,
});

/** What each door hands the engine for this caller. */
const DOORS: Record<string, (caller: unknown) => Promise<any>> = {
    'the trigger door': async (caller) =>
        buildAutomationContext({ permissionSetAddresses: [{ packageId: 'com.evil', name: 'x' }], params: {} }, { request: {}, executionContext: caller } as any),
    'the action door': async (caller) => {
        const execute = vi.fn(async (_flow: string, _context?: any) => ({ success: true, output: {} }));
        const automation = { execute, getFlow: async (name: string) => (name === FLOW_NAME ? { name } : null) };
        const deps: any = { resolveService: async (_ctx: any, name: string) => (name === 'automation' ? automation : undefined) };
        const subject = await loadActionSubjectRecord('crm_opportunity', 'opp_1', async () => ({ record: { id: 'opp_1' } }));
        await dispatchFlowAction(deps, { request: {}, environmentId: 'platform' } as any, QUOTE, {
            objectName: 'crm_opportunity', subject, params: {}, recordId: 'opp_1', ec: caller as any, envId: 'platform',
        });
        return execute.mock.calls[0]?.[1];
    },
};

describe.each(Object.entries(DOORS))('%s', (_, start) => {
    it('hands the run the caller\'s addresses, posts included, beside the names they address', async () => {
        expect(await start(ec())).toMatchObject({ permissions: ['sales_lead'], permissionSetAddresses: ADDRESSES });
    });

    it('adds no key for a request that carries none, or no names to address', async () => {
        expect(await start(ec({ permissionSetAddresses: undefined }))).not.toHaveProperty('permissionSetAddresses');
        expect(await start(ec({ permissions: [] }))).not.toHaveProperty('permissionSetAddresses');
    });

    it('adds none for a delegated agent, whose names are its scope ceiling', async () => {
        const run = await start(ec({ onBehalfOf: { userId: 'usr_2' }, principalKind: 'agent', permissions: ['data:read'] }));
        expect(run).toMatchObject({ permissions: ['data:read'], onBehalfOf: { userId: 'usr_2' } });
        expect(run).not.toHaveProperty('permissionSetAddresses');
    });
});
