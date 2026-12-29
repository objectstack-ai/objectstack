/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39045 — the runner hands an action's declared `notices`
 * (`ActionSchema.notices`) to the dialog the action opens before it runs, in
 * declared order, beside the record the dispatch runs against: the confirm
 * dialog's `options.notices` for a param-less action, the param dialog's
 * `notices` argument for one that collects params (and then never the confirm
 * dialog too). The runner judges no condition: the dialog holds the scope.
 */
import { describe, it, expect, vi } from 'vitest';
import { ActionRunner, type ActionDef } from '../ActionRunner';

const MAIL = {
  severity: 'warning' as const,
  title: 'Mail is not configured on this server',
  visible: 'has(features.emailDelivery) && features.emailDelivery != true',
};
const SECOND = { body: 'Second notice' };

async function confirmOptionsFor(def: ActionDef, record?: Record<string, unknown>): Promise<unknown> {
  const runner = new ActionRunner({ objectName: 'sys_invitation', ...(record ? { record } : {}) });
  const confirm = vi.fn().mockResolvedValue(false);
  runner.setConfirmHandler(confirm);
  await runner.execute(def);
  expect(confirm).toHaveBeenCalledTimes(1);
  return confirm.mock.calls[0][1];
}

describe('the runner hands an action\'s notices to its dialog (objectstack#39045)', () => {
  it('a confirm-only action: the notices ride the confirm options, named, in declared order, with the record', async () => {
    const options = await confirmOptionsFor({
      name: 'cancel_invitation',
      label: 'Cancel Invitation',
      onClick: () => {},
      confirmText: 'Cancel this invitation?',
      notices: { mail_not_delivered: MAIL, second: SECOND },
    }, { id: 'inv1', email: 'a@example.com' });
    expect(options).toEqual({
      title: 'Cancel Invitation',
      confirmText: 'Cancel Invitation',
      notices: {
        notices: [{ ...MAIL, name: 'mail_not_delivered' }, { ...SECOND, name: 'second' }],
        record: { id: 'inv1', email: 'a@example.com' },
      },
    });
  });

  it('a row dispatch reads the row as the record, not the page record', async () => {
    const options = await confirmOptionsFor({
      onClick: () => {},
      confirmText: 'Proceed?',
      params: { _rowRecord: { id: 'row1' } },
      notices: { second: SECOND },
    }, { id: 'page1' }) as { notices: { record: unknown } };
    expect(options.notices.record).toEqual({ id: 'row1' });
  });

  it('no record: the notices travel without one', async () => {
    const options = await confirmOptionsFor({
      onClick: () => {},
      confirmText: 'Proceed?',
      notices: { second: SECOND },
    });
    expect(options).toEqual({ notices: { notices: [{ ...SECOND, name: 'second' }] } });
  });

  it('CONTROL: no notices, no key in the bag', async () => {
    const options = await confirmOptionsFor({
      label: 'Cancel Invitation',
      onClick: () => {},
      confirmText: 'Cancel this invitation?',
    });
    expect(options).not.toHaveProperty('notices');
  });

  it('an action that collects params draws its notices in the param dialog alone', async () => {
    const runner = new ActionRunner({ objectName: 'sys_user', record: { id: 'u1' } });
    const confirm = vi.fn().mockResolvedValue(true);
    const collect = vi.fn().mockResolvedValue(null);
    runner.setConfirmHandler(confirm);
    runner.setParamCollectionHandler(collect);
    await runner.execute({
      name: 'invite_user',
      label: 'Invite User',
      onClick: () => {},
      confirmText: 'Invite?',
      params: [{ name: 'email', type: 'text' }] as never,
      notices: { mail_not_delivered: MAIL },
    });
    expect(confirm.mock.calls[0][1]).not.toHaveProperty('notices');
    expect(collect).toHaveBeenCalledTimes(1);
    expect(collect.mock.calls[0][5]).toEqual({
      notices: [{ ...MAIL, name: 'mail_not_delivered' }],
      record: { id: 'u1' },
    });
  });

  it('CONTROL: a param action with no notices hands the param dialog none', async () => {
    const runner = new ActionRunner({ objectName: 'sys_user' });
    const collect = vi.fn().mockResolvedValue(null);
    runner.setParamCollectionHandler(collect);
    await runner.execute({
      name: 'invite_user',
      onClick: () => {},
      params: [{ name: 'email', type: 'text' }] as never,
    });
    expect(collect.mock.calls[0][5]).toBeUndefined();
  });
});
