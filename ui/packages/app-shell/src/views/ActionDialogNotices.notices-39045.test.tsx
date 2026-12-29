/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39045 — an action's declared `notices` (`ActionSchema.notices`)
 * are drawn in the dialog it opens before it runs, between the title and the
 * description, each while its condition holds against the dispatch's record
 * and the host predicate scope. Fail-closed and loud: a condition that cannot
 * be evaluated draws nothing and says so. The runner half (which dialog gets
 * them, with which record) is `ActionRunner.dialogNotices-39045.test.ts`.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import type { ActionDialogNotices, ActionParamDef } from '@object-ui/core';
import { PredicateScopeProvider } from '@object-ui/react';
import { ActionConfirmDialog } from './ActionConfirmDialog';
import { ActionParamDialog } from './ActionParamDialog';
import { localizeDialogNotices, visibleDialogNotices } from './ActionDialogNotices';

const MAIL_CONDITION = 'has(features.emailDelivery) && features.emailDelivery != true';

function mailNotice(extra: Partial<ActionDialogNotices> = {}): ActionDialogNotices {
  return {
    notices: [{
      name: 'mail_not_delivered',
      severity: 'warning',
      title: 'Mail is not configured on this server',
      body: 'No email will go out.',
      visible: MAIL_CONDITION,
    }],
    ...extra,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('visibleDialogNotices — which notices hold (objectstack#39045)', () => {
  it('draws the mail notice while the deployment says it delivers no mail', () => {
    expect(visibleDialogNotices(mailNotice(), { features: { emailDelivery: false } }).map((n) => n.name))
      .toEqual(['mail_not_delivered']);
  });

  it('CONTROL: not while mail is delivered', () => {
    expect(visibleDialogNotices(mailNotice(), { features: { emailDelivery: true } })).toEqual([]);
  });

  it('not while the host has not received the flag (the `has()` conjunct)', () => {
    expect(visibleDialogNotices(mailNotice(), { features: {} })).toEqual([]);
  });

  it('no condition draws the notice; a boolean is its own verdict', () => {
    const notices: ActionDialogNotices = {
      notices: [{ name: 'always', body: 'a' }, { name: 'never', body: 'b', visible: false }, { name: 'yes', body: 'c', visible: true }],
    };
    expect(visibleDialogNotices(notices, {}).map((n) => n.name)).toEqual(['always', 'yes']);
  });

  it('reads the dispatch\'s record as `record`', () => {
    const notices: ActionDialogNotices = {
      notices: [{ name: 'expired', body: 'This quote has expired.', visible: "record.status == 'expired'" }],
      record: { id: 'q1', status: 'expired' },
    };
    expect(visibleDialogNotices(notices, {}).map((n) => n.name)).toEqual(['expired']);
    expect(visibleDialogNotices({ ...notices, record: { id: 'q2', status: 'open' } }, {})).toEqual([]);
  });

  it('fail-closed and loud: a condition that cannot be evaluated draws nothing and is reported', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const notices: ActionDialogNotices = {
      notices: [{ name: 'broken', body: 'x', visible: 'features.emailDelivery != true' }],
    };
    expect(visibleDialogNotices(notices, { features: {} }, 'Invite User')).toEqual([]);
    expect(warn).toHaveBeenCalled();
    expect(warn.mock.calls.flat().join(' ')).toContain('notice "broken" of action "Invite User"');
  });

  it('keeps the declared order', () => {
    const notices: ActionDialogNotices = {
      notices: [{ name: 'b_first', body: '1' }, { name: 'a_second', body: '2' }],
    };
    expect(visibleDialogNotices(notices, {}).map((n) => n.name)).toEqual(['b_first', 'a_second']);
  });
});

describe('localizeDialogNotices — the param dialog\'s copy (objectstack#39045)', () => {
  it('reads the bundle at the notice\'s name first, then the authored text, in declared order', () => {
    const resolve = vi.fn((notice: string, attr: 'title' | 'body', fallback?: string) =>
      notice === 'mail_not_delivered' && attr === 'title' ? '服务器未配置邮件' : fallback);
    const localized = localizeDialogNotices(mailNotice({ record: { id: 'u1' } }), resolve, 'zh-CN');
    expect(localized).toEqual({
      notices: [{
        name: 'mail_not_delivered',
        severity: 'warning',
        title: '服务器未配置邮件',
        body: 'No email will go out.',
        visible: MAIL_CONDITION,
      }],
      record: { id: 'u1' },
    });
  });

  it('collapses an inline locale map before the bundle sees it', () => {
    const resolve = vi.fn((_n: string, _a: 'title' | 'body', fallback?: string) => fallback);
    const localized = localizeDialogNotices(
      { notices: [{ name: 'n', body: { en: 'English', 'zh-CN': '中文' } }] },
      resolve,
      'zh-CN',
    );
    expect(resolve).toHaveBeenCalledWith('n', 'body', '中文');
    expect(localized?.notices[0].body).toBe('中文');
  });

  it('nothing to draw answers undefined', () => {
    expect(localizeDialogNotices(undefined, () => undefined, 'en')).toBeUndefined();
    expect(localizeDialogNotices({ notices: [] }, () => undefined, 'en')).toBeUndefined();
  });
});

function withFeatures(features: Record<string, unknown>, ui: React.ReactElement) {
  return render(<PredicateScopeProvider scope={{ features }}>{ui}</PredicateScopeProvider>);
}

describe('the two dialogs draw the notices above the description (objectstack#39045)', () => {
  it('the confirm dialog, while mail is off', async () => {
    withFeatures({ emailDelivery: false }, (
      <ActionConfirmDialog
        state={{ open: true, message: 'Resend the invitation?', options: { title: 'Resend Invitation', notices: mailNotice() }, resolve: vi.fn() }}
        onOpenChange={() => {}}
      />
    ));
    const region = await screen.findByTestId('action-dialog-notices');
    const notice = within(region).getByText('Mail is not configured on this server').closest('[data-notice]');
    expect(notice?.getAttribute('data-notice')).toBe('mail_not_delivered');
    expect(notice?.getAttribute('data-severity')).toBe('warning');
    expect(within(region).getByText('No email will go out.')).toBeTruthy();
    // Above the question.
    const question = screen.getByText('Resend the invitation?');
    expect(region.compareDocumentPosition(question) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('CONTROL: the confirm dialog draws none while mail is on', async () => {
    withFeatures({ emailDelivery: true }, (
      <ActionConfirmDialog
        state={{ open: true, message: 'Resend the invitation?', options: { title: 'Resend Invitation', notices: mailNotice() }, resolve: vi.fn() }}
        onOpenChange={() => {}}
      />
    ));
    expect(await screen.findByText('Resend the invitation?')).toBeTruthy();
    expect(screen.queryByTestId('action-dialog-notices')).toBeNull();
  });

  const EMAIL: ActionParamDef[] = [{ name: 'email', label: 'Email', type: 'text' }];

  it('the param dialog, while mail is off, above the description', async () => {
    withFeatures({ emailDelivery: false }, (
      <ActionParamDialog
        state={{ open: true, params: EMAIL, title: 'Invite User', description: 'Invite someone by email address.', notices: mailNotice(), resolve: vi.fn() }}
        onOpenChange={() => {}}
      />
    ));
    const region = await screen.findByTestId('action-dialog-notices');
    expect(within(region).getByText('Mail is not configured on this server')).toBeTruthy();
    const description = screen.getByText('Invite someone by email address.');
    expect(region.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('CONTROL: the param dialog draws none while mail is on, and none when the action declares none', async () => {
    withFeatures({ emailDelivery: true }, (
      <ActionParamDialog
        state={{ open: true, params: EMAIL, title: 'Invite User', notices: mailNotice(), resolve: vi.fn() }}
        onOpenChange={() => {}}
      />
    ));
    expect(await screen.findByText('Invite User')).toBeTruthy();
    expect(screen.queryByTestId('action-dialog-notices')).toBeNull();
  });
});
