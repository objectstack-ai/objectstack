/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The template form names `{{ sender_avatar }}` under every topic (maintainer
 * ruling 7473784420, Q4 A′): one line beside the topic's own list, never a
 * member of it, saying where the platform fills it.
 *
 *  - drawn under a declared list, under "sends none" and under the generic list;
 *  - the topic's own list and the `{{ topic }}` line are unchanged by it;
 *  - nothing is drawn before a topic is chosen;
 *  - the words come from the pack under a provider, and from the inline
 *    English default without one.
 */
import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';
import { NotificationTopicVariables } from '../widgets/NotificationTopicVariables';
import type { PreferenceOptionItem } from '../widgets/preferenceOptions';

afterEach(cleanup);

const KEY = 'fields.notificationTopicVariables.senderAvatar';

function topic(variables: PreferenceOptionItem['variables']): PreferenceOptionItem {
  return { name: 'approval.approved', wildcard: false, configured: true, variables };
}

const DECLARED = topic([{ name: 'record_name', description: 'The name of the approved record.' }]);
const NONE = topic([]);

describe('the template form names {{ sender_avatar }} under every topic', () => {
  it.each([
    ['a topic that declares its variables', DECLARED, 'declared'],
    ['a topic that declares it sends none', NONE, 'none'],
    ['a topic the list does not hold', undefined, 'generic'],
  ])('draws the line under %s, outside the topic list', (_case, entry, kind) => {
    render(<NotificationTopicVariables topic="approval.approved" entry={entry} />);
    const pane = screen.getByTestId('notification-topic-variables');
    expect(pane).toHaveAttribute('data-variables', kind);
    const line = within(pane).getByTestId('notification-topic-variables-sender-avatar');
    expect(Array.from(line.querySelectorAll('code')).map((n) => n.textContent)).toEqual(['{{ sender_avatar }}']);
    expect(line).toHaveTextContent('In an HTML email, the picture of the person who acted.');
    expect(line).not.toHaveTextContent(KEY);
    // Not a member of any list the topic offers.
    expect(within(pane).queryAllByRole('term').map((n) => n.textContent)).not.toContain('{{ sender_avatar }}');
  });

  it('leaves the topic list and the {{ topic }} line as they were', () => {
    render(<NotificationTopicVariables topic="approval.approved" entry={DECLARED} />);
    const pane = screen.getByTestId('notification-topic-variables');
    expect(within(pane).getAllByRole('term').map((n) => n.textContent)).toEqual(['{{ record_name }}']);
    const always = within(pane).getByTestId('notification-topic-variables-always');
    expect(Array.from(always.querySelectorAll('code')).map((n) => n.textContent)).toEqual(['{{ topic }}']);
  });

  it('draws nothing before a topic is chosen', () => {
    render(<NotificationTopicVariables topic="" entry={undefined} />);
    expect(screen.queryByTestId('notification-topic-variables-sender-avatar')).toBeNull();
  });

  it.each([
    ['en', 'In an HTML email, the picture of the person who acted.'],
    ['zh-Hans', '仅在 HTML 邮件中显示触发通知者的头像。'],
  ])('reads the %s pack under a provider', async (language, firstSentence) => {
    render(
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
        <NotificationTopicVariables topic="approval.approved" entry={NONE} />
      </I18nProvider>,
    );
    const line = await screen.findByTestId('notification-topic-variables-sender-avatar');
    expect(line).toHaveTextContent(firstSentence);
    expect(line).not.toHaveTextContent(KEY);
  });
});
