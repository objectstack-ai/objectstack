// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47725: the timeline marks a decision a stand-by approver made,
 * who was not asked for it. An ordinary decision, and a row that does not say,
 * stay unmarked.
 */
import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';

import { ApprovalActionTimeline } from './ApprovalActionTimeline';

const row = (id: string, actor_name: string, extra: Record<string, unknown> = {}) => ({
  id, request_id: 'r1', action: 'approve', actor_id: id, actor_name, created_at: '2026-12-27T08:00:00Z', ...extra,
});
const ACTIONS = [
  row('a1', 'Amy', { via_standby: false, via_override: false }),
  row('a2', 'Sam', { via_standby: true, via_override: false }),
  row('a3', 'Old Row'),
];
const show = (language: string) => render(
  <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
    <ApprovalActionTimeline actions={ACTIONS} />
  </I18nProvider>,
);

afterEach(cleanup);

describe('ApprovalActionTimeline: a stand-by decision (objectstack#47725)', () => {
  it('marks the stand-by approver, and no one else', async () => {
    show('en');
    const sam = (await screen.findByText('Sam')).closest('li')!;
    const chips = screen.getAllByTestId('via-standby-chip');
    expect(chips).toHaveLength(1);
    expect(within(sam).getByTestId('via-standby-chip')).toBe(chips[0]);
    expect(chips[0]!.textContent).toBe('Stand-by approver');
    expect(chips[0]!.getAttribute('title')).toMatch(/not asked/);
    expect(screen.queryByTestId('via-override-chip')).toBeNull();
  });

  it('says so in the reader\'s language', async () => {
    show('zh-CN');
    await waitFor(() => expect(screen.getByTestId('via-standby-chip').textContent).toBe('后备审批人'));
  });
});
