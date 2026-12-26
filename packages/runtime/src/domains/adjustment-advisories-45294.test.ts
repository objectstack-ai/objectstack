// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45294] Both adjustment doors answer the approval steps a saved change
 * breaks as `advisories`, the key and the element of a metadata save's answer:
 * present only when there is one, in the caller's language, and never in the
 * way of the save. What is judged is pinned with the write, in
 * `protocol-decider-write-setup-adjustments-45294.test.ts` (`@objectstack/objectql`).
 */

import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import '@objectstack/metadata';
import { RuntimeAuthoringIssueSchema } from '@objectstack/spec/api';
import { PermissionSetAdjustmentAnswerSchema } from '@objectstack/spec/security';
import {
    bootAdjustmentRig, useRigHome, dropRigHome, destroyRigs, salesUserAsShipped, ADMIN, CRM, SALES_USER,
} from './__fixtures__/permission-set-adjustment-rig.js';

beforeAll(useRigHome);
afterAll(dropRigHome);
afterEach(destroyRigs);

const POSITION = 'crm_sales_rep';
const RULE = 'flow-decider-write-ungranted';

/** The CRM's own flow: a sales rep approves, then a step edits the account as whoever approved. */
const FLOW = {
    name: 'crm_account_approval', label: 'Account approval', version: 1, status: 'active', type: 'screen', variables: [],
    nodes: [
        { id: 'start', type: 'start', label: 'Start', config: {} },
        { id: 'ask', type: 'approval', label: 'Rep approval', config: { approvers: [{ type: 'position', value: POSITION }] } },
        { id: 'done', type: 'update_record', label: 'Rename', config: { objectName: 'crm_account', filter: { id: 'x' }, fields: { name: 'Checked' } } },
        { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
        { id: 'e1', source: 'start', target: 'ask' }, { id: 'e2', source: 'ask', target: 'done', label: 'approve' },
        { id: 'e3', source: 'ask', target: 'end', label: 'reject' }, { id: 'e4', source: 'done', target: 'end' },
    ],
};

async function boot() {
    const rig = await bootAdjustmentRig();
    rig.engine.registry.registerItem('flow', FLOW as any, 'name' as any, CRM);
    const putPosition = (body: unknown, ctx = ADMIN()) => rig.dispatcher.handleSecurity(`/positions/${POSITION}/adjustment`, 'PUT', body, {}, ctx);
    return { ...rig, putPosition };
}

/** The set as shipped, less the right to edit an account. */
const withoutEdit = () => {
    const edited = salesUserAsShipped();
    edited.objects.crm_account.allowEdit = false;
    edited.objects.crm_account.allowCreate = false;
    return edited;
};

const inChinese = () => {
    const ctx = ADMIN() as any;
    ctx.executionContext.locale = 'zh-CN';
    return ctx;
};

describe('[#45294] an adjustment door answers the approval step its change breaks', () => {
    it('the permission-set door: on the save, not on the dry run, and no key once nothing breaks', async () => {
        const rig = await boot();
        const dry = await rig.put(SALES_USER, { permissionSet: withoutEdit() }, ADMIN(), { dryRun: 'true' });
        expect(dry.response?.status, JSON.stringify(dry.response?.body)).toBe(200);
        expect(dry.response?.body?.data).not.toHaveProperty('advisories');

        const saved = await rig.put(SALES_USER, { permissionSet: withoutEdit() }, inChinese());
        expect(saved.response?.status, JSON.stringify(saved.response?.body)).toBe(200);
        const data = saved.response?.body?.data;
        expect(data.outcome).toBe('saved');
        expect(data.advisories).toEqual([expect.objectContaining({
            rule: RULE, severity: 'warning', path: 'flows.crm_account_approval.nodes[2]', userMessage: expect.stringMatching(/[\u4e00-\u9fff]/),
        })]);
        expect(PermissionSetAdjustmentAnswerSchema.safeParse(data).error?.issues).toBeUndefined();
        expect(await rig.rows()).toHaveLength(1);

        const restored = await rig.put(SALES_USER, { permissionSet: salesUserAsShipped(), confirmWidening: true });
        expect(restored.response?.body?.data.outcome).toBe('deleted');
        expect(restored.response?.body?.data).not.toHaveProperty('advisories');
    }, 60_000);

    it('the position door: when a set is taken out, and when restoring takes out the set that gave the right', async () => {
        const rig = await boot();
        const taken = await rig.putPosition({ removeSets: [SALES_USER] }, inChinese());
        expect(taken.response?.status, JSON.stringify(taken.response?.body)).toBe(200);
        const [finding] = taken.response?.body?.data.advisories ?? [];
        expect(finding).toMatchObject({ rule: RULE, severity: 'warning', userMessage: expect.stringMatching(/[\u4e00-\u9fff]/) });
        expect(RuntimeAuthoringIssueSchema.safeParse(finding).success).toBe(true);

        const back = await rig.putPosition({});
        expect(back.response?.body?.data).toMatchObject({ outcome: 'deleted' });
        expect(back.response?.body?.data).not.toHaveProperty('advisories');
    }, 60_000);
});
