/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44828 — the timeline's loading and failure lines, its
 * pull-to-refresh line and its record drawer's heading read the bundle.
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { ObjectTimeline } from './ObjectTimeline';

const schema = {
  type: 'timeline' as const,
  objectName: 'task',
  timeline: { titleField: 'name', startDateField: 'due' },
  navigation: { mode: 'drawer' as const },
};

function mount(language: string, find: () => Promise<unknown>) {
  const dataSource = {
    find: vi.fn(find),
    getObjectSchema: vi.fn(async () => ({ name: 'task', fields: { name: { type: 'text' }, due: { type: 'date' } } })),
  };
  render(
    <I18nProvider persistLanguage={false} config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <ObjectTimeline schema={schema} dataSource={dataSource as never} />
    </I18nProvider>,
  );
}

afterEach(cleanup);

describe.each([
  ['de', 'Zeitleiste wird geladen…', 'Fehler beim Laden der Zeitleiste: HTTP 500', 'Zum Aktualisieren ziehen', 'Zeitleisteneintrag'],
  ['en', 'Loading timeline…', 'Error loading timeline: HTTP 500', 'Pull to refresh', 'Timeline Item'],
])('timeline words in %s (objectstack#44828)', (language, loading, failed, pull, item) => {
  it('the loading line', async () => {
    mount(language, () => new Promise(() => {}));
    expect(await screen.findByText(loading)).toBeInTheDocument();
  });

  it('the failed load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mount(language, async () => { throw new Error('HTTP 500'); });
    expect(await screen.findByText(failed)).toBeInTheDocument();
  });

  it('the pull-to-refresh line and the heading of the record drawer', async () => {
    mount(language, async () => ({ data: [{ id: 't1', name: 'Ship it', due: '2026-12-24' }], total: 1 }));
    const canvas = await screen.findByTestId('timeline-canvas');
    const title = await screen.findByText('Ship it');
    fireEvent.touchStart(canvas, { touches: [{ clientY: 10 }] });
    fireEvent.touchMove(canvas, { touches: [{ clientY: 50 }] });
    expect(await screen.findByText(pull)).toBeInTheDocument();
    fireEvent.click(title);
    expect(await screen.findByRole('dialog', { name: item })).toBeInTheDocument();
  });
});
