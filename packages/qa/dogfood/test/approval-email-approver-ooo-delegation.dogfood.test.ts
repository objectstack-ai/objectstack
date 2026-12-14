// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A `user` approver named by email is rerouted by that approver's
// out-of-office delegation, on a real boot, through the HTTP doors.
//
// The out-of-office lookup matches a delegation on `delegator_id`, which holds
// a user id. A `user` approver's value may be the id or the email a `sys_user`
// row carries; an email-valued slot used to reach the lookup as the email, so
// it matched no delegation and the request stayed with the absent approver
// while their delegate never saw it.
//
//   ⭐ CONTROL: with no delegation, the request opens on the email, as before;
//   ⭐ once the approver records their own delegation through
//      `/api/v1/data/sys_approval_delegation`, the next request opens on the
//      delegate's user id, and the delegate finds it in their "My Pending".
//
// The fixture is the admin-rescue one: its staffed object routes one request
// to a named user by email.

import { describe, it, expect } from 'vitest';
import { bootStack } from '@objectstack/verify';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import { MessagingServicePlugin } from '@objectstack/service-messaging';
import {
  adminRescueStack,
  adminRescueSecurity,
  STAFFED_APPROVER_EMAIL,
} from './fixtures/admin-rescue-slate-fixture.js';

const SYS = { context: { isSystem: true } } as const;
const SUBMITTER = 'email-ooo-submitter@example.com';
const DELEGATE = 'email-ooo-delegate@example.com';

describe('an email-valued user approver is rerouted by their out-of-office delegation', () => {
  it(
    'opens on the email with no delegation, and on the delegate once the approver records one',
    async () => {
      const stack = await bootStack(adminRescueStack as unknown as Parameters<typeof bootStack>[0], {
        automation: true,
        security: adminRescueSecurity(),
        extraPlugins: [
          new MessagingServicePlugin({ reliableDelivery: false }),
          new RecordChangeTriggerPlugin(),
          new ApprovalsServicePlugin(),
        ],
      });
      try {
        const ql: any = await stack.kernel.getServiceAsync('objectql');
        const idOf = async (email: string): Promise<string> => {
          const u = await ql.findOne('sys_user', { where: { email }, context: SYS.context });
          return String(u?.id ?? '');
        };
        // The dev admin first, so the sign-ups below are plain members.
        await stack.signIn();
        const submitterToken = await stack.signUp(SUBMITTER);
        const approverToken = await stack.signUp(STAFFED_APPROVER_EMAIL);
        const delegateToken = await stack.signUp(DELEGATE);
        const delegateId = await idOf(DELEGATE);
        expect(delegateId).not.toBe('');

        const slateOf = async (recordId: string): Promise<string[]> => {
          const [request] = await ql.find('sys_approval_request', {
            where: { object_name: 'admin_rescue_staffed', record_id: recordId, status: 'pending' },
            context: SYS.context,
          });
          expect(request, 'the flow opened a pending request').toBeTruthy();
          const raw = request.pending_approvers;
          return (Array.isArray(raw) ? raw : typeof raw === 'string' && raw.startsWith('[') ? JSON.parse(raw) : [raw])
            .map(String);
        };
        const submit = async (name: string): Promise<string> => {
          const res = await stack.apiAs(submitterToken, 'POST', '/data/admin_rescue_staffed', { name });
          const body = (await res.json()) as any;
          expect(res.status, JSON.stringify(body)).toBe(201);
          return String(body?.id ?? body?.record?.id ?? body?.data?.id ?? '');
        };

        // ⭐ CONTROL — no delegation: the slot is the email the flow names.
        expect(await slateOf(await submit('before the delegation'))).toEqual([STAFFED_APPROVER_EMAIL]);

        // The approver records their own out-of-office delegation.
        const declared = await stack.apiAs(approverToken, 'POST', '/data/sys_approval_delegation', {
          delegate_id: delegateId,
          reason: 'approver away, delegate covers',
        });
        expect(declared.status, JSON.stringify(await declared.clone().json())).toBe(201);

        // ⭐ The next request opens on the delegate.
        const rerouted = await submit('after the delegation');
        expect(await slateOf(rerouted)).toEqual([delegateId]);
        const mine = await stack.apiAs(
          delegateToken, 'GET',
          `/approvals/requests?status=pending&approverId=${encodeURIComponent(delegateId)},${encodeURIComponent(DELEGATE)}&limit=50`,
        );
        expect(mine.status).toBe(200);
        expect(((await mine.json()) as { data: Array<{ record_id?: string }> }).data.map((r) => r.record_id))
          .toEqual([rerouted]);
      } finally {
        await stack.stop();
      }
    },
    120_000,
  );
});
