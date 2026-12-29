/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43001 — a gallery's sections draw each grouping level's own
 * heading (`GroupingFieldSchema.label`) and empty-group word (`nullLabel`), as
 * the grid's group headers do. A level that declares neither draws what it drew
 * before: the value alone, and "(empty)". The text is presentation only, so it
 * never moves a section.
 */

import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';
import { SchemaRendererProvider } from '@object-ui/react';
import { ObjectGallery } from '../ObjectGallery';

const DEF = {
  name: 'token',
  fields: {
    name: { type: 'text', label: 'Name' },
    client: { type: 'text', label: 'Client ID' },
    scope: { type: 'text', label: 'Scope' },
  },
};
const ROWS = [
  { id: '1', name: 'Token A', client: 'console', scope: 'read' },
  { id: '2', name: 'Token B', client: null, scope: 'read' },
  { id: '3', name: 'Token C', client: 'console', scope: null },
];

/** The section headers in drawn order, each as its text with the count last. */
async function sectionsOf(
  fields: Array<Record<string, unknown>>,
  { language, count = 2 }: { language?: string; count?: number } = {},
): Promise<{ texts: string[]; captions: string[] }> {
  const dataSource = {
    find: vi.fn().mockResolvedValue(ROWS),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn(async () => DEF),
  };
  const gallery = (
    <SchemaRendererProvider dataSource={dataSource as never}>
      <ObjectGallery
        schema={{ type: 'object-gallery', objectName: 'token', gallery: { titleField: 'name' }, grouping: { fields } } as never}
      />
    </SchemaRendererProvider>
  );
  const { container } = render(
    language ? <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>{gallery}</I18nProvider> : gallery,
  );
  const headers = () => Array.from(container.querySelectorAll('button')).filter((b) => /\d+$/.test(b.textContent ?? ''));
  await waitFor(() => expect(headers()).toHaveLength(count));
  return {
    texts: headers().map((b) => (b.textContent ?? '').replace(/\s+/g, ' ').trim()),
    captions: Array.from(container.querySelectorAll('.group-label-caption')).map((el) => el.textContent ?? ''),
  };
}

describe('gallery sections draw the grouping level text (objectstack#43001)', () => {
  it('draws `label` beside every section value and `nullLabel` as the empty section', async () => {
    const { texts, captions } = await sectionsOf([{ field: 'client', label: 'OAuth client', nullLabel: 'No client' }]);
    expect(captions).toEqual(['OAuth client', 'OAuth client']);
    // The empty section stays first, where "(empty)" sorts (the control below),
    // although "No client" sorts after "console".
    expect(texts).toEqual(['OAuth clientNo client1', 'OAuth clientconsole2']);
  });

  it('CONTROL — a level with neither key draws the value alone and "(empty)"', async () => {
    const { texts, captions } = await sectionsOf([{ field: 'client' }]);
    expect(captions).toEqual([]);
    expect(texts).toEqual(['(empty)1', 'console2']);
  });

  it('resolves inline locale maps in the reader\'s language', async () => {
    const { texts } = await sectionsOf(
      [{
        field: 'client',
        label: { en: 'OAuth client', 'zh-CN': 'OAuth 客户端' },
        nullLabel: { en: 'No client', 'zh-CN': '无客户端' },
      }],
      { language: 'zh-CN' },
    );
    expect(texts).toEqual(['OAuth 客户端无客户端1', 'OAuth 客户端console2']);
  });

  it('gives each level of a nested grouping its own text', async () => {
    const { texts } = await sectionsOf(
      [
        { field: 'client', label: 'OAuth client' },
        { field: 'scope', nullLabel: 'No scope' },
      ],
      { count: 3 },
    );
    expect(texts).toEqual([
      'OAuth client(empty) / read1',
      'OAuth clientconsole / No scope1',
      'OAuth clientconsole / read1',
    ]);
  });
});
