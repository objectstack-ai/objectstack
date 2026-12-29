/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40048 — the `notification-channel` picker names each channel in
 * the reader's language beside its id (`notificationChannels.<id>`, the same
 * names the notification settings page draws), on the template form and on
 * the preference form alike. A channel the pack does not name reads as its id;
 * the value written is still the id.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';
import { SchemaRendererProvider } from '@object-ui/react';
import { NotificationChannelField } from '../RegistryRefField';
import { withFormObject } from '../permissionSetHolders';

const ANSWER = {
  success: true,
  data: {
    topics: [{ value: '*', wildcard: true, sources: [] }],
    channels: [
      { value: '*', wildcard: true, configured: true },
      { value: 'inbox', wildcard: false, configured: true },
      { value: 'push', wildcard: false, configured: false },
      { value: 'whatsapp', wildcard: false, configured: true },
    ],
    templateChannels: [
      { value: 'email', wildcard: false, configured: true },
      { value: 'sms', wildcard: false, configured: false },
    ],
  },
};

function channelOn(objectName: string) {
  return withFormObject({ name: 'channel', type: 'text', label: 'Channel', widget: 'notification-channel' }, objectName) as any;
}

function mountIn(language: string, objectName: string) {
  const apiFetch = vi.fn(async () => new Response(JSON.stringify(ANSWER), { status: 200 }));
  const onChange = vi.fn();
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <SchemaRendererProvider dataSource={null} apiFetch={apiFetch}>
        <NotificationChannelField value="" onChange={onChange} field={channelOn(objectName)} />
      </SchemaRendererProvider>
    </I18nProvider>,
  );
  return { onChange };
}

function optionTexts(): string[] {
  return within(screen.getByRole('listbox'))
    .getAllByRole('option')
    .map((option) => option.textContent ?? '');
}

afterEach(() => cleanup());

describe('notification-channel names its channels in the reader’s language (objectstack#40048)', () => {
  it('on the template form, in zh: each channel by its name beside its id, and the id is what is written', async () => {
    const { onChange } = mountIn('zh', 'sys_notification_template');
    fireEvent.click(await screen.findByTestId('preference-option-templateChannels'));
    const texts = optionTexts();
    expect(texts[0]).toBe('邮件 (email)');
    expect(texts[1]).toContain('短信 (sms)');
    fireEvent.click(screen.getByText('邮件 (email)'));
    expect(onChange).toHaveBeenCalledWith('email');
  });

  it('on the preference form, in en: named channels beside their ids, an unnamed one by its id', async () => {
    mountIn('en', 'sys_notification_preference');
    fireEvent.click(await screen.findByTestId('preference-option-channels'));
    const texts = optionTexts();
    expect(texts).toContain('In-app (inbox)');
    expect(texts.some((text) => text.startsWith('Push (push)'))).toBe(true);
    expect(texts).toContain('whatsapp');
  });
});
