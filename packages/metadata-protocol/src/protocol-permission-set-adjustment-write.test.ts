// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `judgePermissionSetAdjustment` judges a row and writes nothing. That rests on
 * the host it is typed against, which names no member that saves or deletes:
 * the closed list below reds `typecheck` when a member is added to it. What the
 * judgement refuses is pinned against the real gate in plugin-security
 * (`permission-extension-agent-ceiling-gate.test.ts`).
 */

import { describe, expect, expectTypeOf, it } from 'vitest';
import { judgePermissionSetAdjustment, type PermissionSetAdjustmentJudgeHost } from './protocol-permission-set-adjustment-write.js';

describe('[ADR-0168 D3.3] judgePermissionSetAdjustment', () => {
    it('its host is four members, none of which saves or deletes, and it needs no other', async () => {
        expectTypeOf<keyof PermissionSetAdjustmentJudgeHost>()
            .toEqualTypeOf<'runAuthoringGate' | 'authoringChannel' | 'readMetaItem' | 'unknownGrantObjectSaveRefusal'>();
        const gate: unknown[] = [];
        const host = {
            authoringChannel: 'environment',
            readMetaItem: async () => { throw Object.assign(new Error('no such item'), { status: 404 }); },
            unknownGrantObjectSaveRefusal: async () => undefined,
            runAuthoringGate: async (ctx: unknown) => { gate.push(ctx); },
        } as unknown as PermissionSetAdjustmentJudgeHost;
        const item = { extend: 'crm_sales_user', package: 'com.example.crm', objects: {} };
        await expect(judgePermissionSetAdjustment.call(host, { name: 'crm_sales_user', packageId: 'com.example.crm.custom', item }))
            .resolves.toBeUndefined();
        expect(gate).toEqual([{
            type: 'permission_extension', name: 'crm_sales_user', state: 'active', body: item, packageId: 'com.example.crm.custom',
        }]);
    });
});
